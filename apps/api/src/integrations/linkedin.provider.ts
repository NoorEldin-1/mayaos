import { fileContents } from "./files";
import type { IntegrationsService } from "./integrations.service";
import { bearer, call, callbackUrl, env, expiry, GraphResponse, Json, MetaApp, post as send, postMedia, requireApp } from "./meta/graph";
import { AccountData, Authorization, Connection, PostData, Provider, PublishResult } from "./provider";

const API = "https://api.linkedin.com/v2";
const MAX_IMAGES = 9;
const POLL_ATTEMPTS = 15;
const EXPIRED = "LinkedIn authorization expired or was revoked. Reconnect the account.";
const RESTLI = { "X-Restli-Protocol-Version": "2.0.0" };

/** Sign-in shared by every LinkedIn card type; each one has its own app and scopes. */
export abstract class LinkedInBase extends Provider {
  protected abstract readonly scopes: string;
  protected abstract app(): MetaApp;

  constructor(protected readonly store: IntegrationsService) {
    super();
  }

  redirectUrl(state: string): string {
    const params = { response_type: "code", client_id: this.app().id, redirect_uri: callbackUrl(this.identifier), scope: this.scopes, state };
    return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams(params)}`;
  }

  protected async token(params: Record<string, string>): Promise<Json> {
    const { id, secret } = this.app();
    const res = await send("https://www.linkedin.com/oauth/v2/accessToken", { ...params, client_id: id, client_secret: secret });
    if (!res.ok || !res.json.access_token) throw new Error(`LinkedIn: ${res.json.error_description ?? `HTTP ${res.status}`}`);
    return res.json;
  }

  protected async exchange(code: string): Promise<Pick<AccountData, "refresh_token" | "token_expiration" | "refresh_token_expiration"> & { access_token: string }> {
    const token = await this.token({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(this.identifier) });
    return {
      access_token: token.access_token,
      refresh_token: token.refresh_token ?? null,
      token_expiration: expiry(token.expires_in),
      refresh_token_expiration: expiry(token.refresh_token_expires_in),
    };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const token = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token }).catch(() => { throw new Error(EXPIRED); });
    return this.store.save(connection.id, {
      access_token: token.access_token, refresh_token: token.refresh_token ?? connection.refresh_token, token_expiration: expiry(token.expires_in),
    });
  }
}

export class LinkedInProvider extends LinkedInBase {
  readonly identifier = "linkedin";
  readonly name = "LinkedIn";
  protected readonly scopes = "openid profile email w_member_social";
  readonly pageInsightsRequirement =
    "LinkedIn page insights need the Community Management API (r_organization_social + rw_organization_admin), which requires LinkedIn partner approval. This connection also posts as a member rather than a company page.";

  constructor(store: IntegrationsService, private readonly pollMs = 3000) {
    super(store);
  }

  protected app(): MetaApp {
    return requireApp({ id: env("LINKEDIN_CLIENT_ID"), secret: env("LINKEDIN_CLIENT_SECRET") }, this.name);
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const tokens = await this.exchange(code);
    const user = checked(await call(`${API}/userinfo`, { headers: bearer(tokens.access_token) }));
    return { ...tokens, name: user.name, username: user.email ?? user.sub, profile_picture: user.picture ?? null, provider_identifier: String(user.sub) };
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const token = connection.access_token;
    // Most LinkedIn apps get no refresh token, so an old token means connecting again.
    if (!token || (connection.token_expiration && connection.token_expiration < new Date())) throw new Error(EXPIRED);
    const author = `urn:li:person:${connection.provider_identifier}`;
    const media = postMedia(data);
    // One video per post, never mixed with images.
    const video = media.find((m) => m.isVideo);
    const assets: string[] = [];
    for (const m of video ? [video] : media.slice(0, MAX_IMAGES)) assets.push(await this.upload(token, author, m.url, m.isVideo));
    const share = {
      shareCommentary: { text: data.content ?? "" },
      shareMediaCategory: !assets.length ? "NONE" : video ? "VIDEO" : "IMAGE",
      ...(assets.length ? { media: assets.map((asset) => ({ status: "READY", media: asset, title: { text: "" }, description: { text: "" } })) } : {}),
    };
    const json = checked(await this.restli(token, `${API}/ugcPosts`, {
      author, lifecycleState: "PUBLISHED",
      specificContent: { "com.linkedin.ugc.ShareContent": share },
      visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" },
    }));
    return { id: json.id ?? "", url: json.id ? `https://www.linkedin.com/feed/update/${json.id}/` : "https://www.linkedin.com/feed/" };
  }

  private restli(token: string, url: string, body?: object): Promise<GraphResponse> {
    const headers = { ...bearer(token), ...RESTLI, ...(body ? { "Content-Type": "application/json" } : {}) };
    return call(url, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) });
  }

  private async upload(token: string, owner: string, url: string, isVideo: boolean): Promise<string> {
    const kind = isVideo ? "video" : "image";
    const { value } = checked(await this.restli(token, `${API}/assets?action=registerUpload`, {
      registerUploadRequest: {
        recipes: [`urn:li:digitalmediaRecipe:feedshare-${kind}`],
        owner,
        serviceRelationships: [{ relationshipType: "OWNER", identifier: "urn:li:userGeneratedContent" }],
      },
    }));
    const target = value?.uploadMechanism?.["com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest"]?.uploadUrl;
    if (!target || !value.asset) throw new Error(`LinkedIn did not return an upload URL for the ${kind}.`);
    const body = new Uint8Array(await fileContents(url));
    checked(await call(target, { method: "PUT", headers: { ...bearer(token), "Content-Type": "application/octet-stream" }, body }, 120_000));
    if (isVideo) await this.ready(token, value.asset);
    return value.asset;
  }

  /** A post that references a video too early shows its text without the video. */
  private async ready(token: string, asset: string): Promise<void> {
    for (let i = 0; i < POLL_ATTEMPTS; i++) {
      const json = checked(await this.restli(token, `${API}/assets/${asset.split(":").pop()}`));
      const status = json.recipes?.[0]?.status;
      if (status === "AVAILABLE") return;
      if (status === "PROCESSING_FAILED") throw new Error("LinkedIn could not process the video. Try a different format or a shorter clip.");
      await new Promise((r) => setTimeout(r, this.pollMs));
    }
    throw new Error("LinkedIn is still processing the video. Please try posting again in a moment.");
  }
}

function checked(res: GraphResponse): Json {
  if (res.ok) return res.json;
  if ([401, 403].includes(res.status)) throw new Error(EXPIRED);
  throw new Error(`LinkedIn: ${res.json.message ?? `HTTP ${res.status}`}`);
}
