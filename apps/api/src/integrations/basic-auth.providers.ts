import type { IntegrationsService } from "./integrations.service";
import { bearer, call, callbackUrl, env, expiry, GraphResponse, Json, MetaApp, postJson, postMedia, requireApp } from "./meta/graph";
import { Authorization, Connection, PostData, Provider, PublishResult } from "./provider";

/** Networks whose token endpoint takes the app's keys as Basic authentication. */
abstract class BasicAuthProvider extends Provider {
  protected abstract readonly authorizeUrl: string;
  protected abstract readonly tokenUrl: string;
  protected abstract readonly authorizeParams: Record<string, string>;
  protected readonly headers: Record<string, string> = {};
  protected abstract app(): MetaApp;

  constructor(protected readonly store: IntegrationsService) {
    super();
  }

  redirectUrl(state: string): string {
    const params = { client_id: this.app().id, redirect_uri: callbackUrl(this.identifier), response_type: "code", state, ...this.authorizeParams };
    return `${this.authorizeUrl}?${new URLSearchParams(params)}`;
  }

  private async token(params: Record<string, string>): Promise<Json> {
    const { id, secret } = this.app();
    const headers = { ...this.headers, Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` };
    const json = this.checked(await call(this.tokenUrl, { method: "POST", headers, body: new URLSearchParams(params) }));
    if (!json.access_token) throw new Error(`${this.name} did not return an access token.`);
    return json;
  }

  protected async exchange(code: string) {
    const token = await this.token({ grant_type: "authorization_code", code, redirect_uri: callbackUrl(this.identifier) });
    return {
      access_token: String(token.access_token),
      refresh_token: (token.refresh_token as string) ?? null,
      token_expiration: expiry(token.expires_in),
      refresh_token_expiration: expiry(token.refresh_token_expires_in),
    };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const token = await this.token({ grant_type: "refresh_token", refresh_token: connection.refresh_token });
    return this.store.save(connection.id, {
      access_token: token.access_token, refresh_token: token.refresh_token ?? connection.refresh_token, token_expiration: expiry(token.expires_in),
    });
  }

  protected checked(res: GraphResponse): Json {
    if (res.ok) return res.json;
    throw new Error(`${this.name}: ${res.json.message ?? `HTTP ${res.status}`}`);
  }
}

export class PinterestProvider extends BasicAuthProvider {
  readonly identifier = "pinterest";
  readonly name = "Pinterest";
  protected readonly authorizeUrl = "https://www.pinterest.com/oauth/";
  protected readonly tokenUrl = "https://api.pinterest.com/v5/oauth/token";
  protected readonly authorizeParams = { scope: "boards:read,pins:read,pins:write,user_accounts:read" };

  protected app(): MetaApp {
    return requireApp({ id: env("PINTEREST_APP_ID"), secret: env("PINTEREST_APP_SECRET") }, this.name);
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const tokens = await this.exchange(code);
    const user = this.checked(await call("https://api.pinterest.com/v5/user_account", { headers: bearer(tokens.access_token) }));
    return { ...tokens, name: user.username, username: user.username, profile_picture: user.profile_image ?? null, provider_identifier: user.username };
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const image = postMedia(data).find((m) => !m.isVideo);
    if (!image) throw new Error("Pinterest requires an image to create a Pin.");
    const description = data.content ?? "";
    const { id } = this.checked(await postJson(connection.access_token, "https://api.pinterest.com/v5/pins", {
      title: [...description].slice(0, 100).join(""),
      description,
      media_source: { source_type: "image_url", url: image.url },
      ...(data.settings.board_id ? { board_id: data.settings.board_id } : {}),
    }));
    return { id: id ?? "", url: id ? `https://pinterest.com/pin/${id}` : "https://pinterest.com" };
  }
}

export class RedditProvider extends BasicAuthProvider {
  readonly identifier = "reddit";
  readonly name = "Reddit";
  protected readonly authorizeUrl = "https://www.reddit.com/api/v1/authorize";
  protected readonly tokenUrl = "https://www.reddit.com/api/v1/access_token";
  protected readonly authorizeParams = { duration: "permanent", scope: "submit identity" };
  // Reddit blocks requests without a name of their own.
  protected readonly headers = { "User-Agent": "KhaMarketing/1.0" };

  protected app(): MetaApp {
    return requireApp({ id: env("REDDIT_CLIENT_ID"), secret: env("REDDIT_CLIENT_SECRET") }, this.name);
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const tokens = await this.exchange(code);
    const user = this.checked(await call("https://oauth.reddit.com/api/v1/me", { headers: { ...this.headers, ...bearer(tokens.access_token) } }));
    return { ...tokens, name: user.name, username: user.name, profile_picture: user.icon_img || null, provider_identifier: String(user.id) };
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const subreddit = String(data.settings.subreddit ?? "").replace(/^\/?r\//i, "");
    if (!subreddit) throw new Error("Reddit publishing requires a target subreddit.");
    const text = data.content ?? "";
    const body = new URLSearchParams({
      sr: subreddit, kind: "self", title: [...String(data.settings.title ?? text)].slice(0, 300).join(""), text, api_type: "json", resubmit: "true",
    });
    const { json } = this.checked(await call("https://oauth.reddit.com/api/submit", { method: "POST", headers: { ...this.headers, ...bearer(connection.access_token) }, body }));
    // Reddit answers 200 even when it refuses the post.
    if (json?.errors?.length) throw new Error(`Reddit: ${json.errors[0][1] ?? json.errors[0][0]}`);
    return { id: json?.data?.id ?? "", url: json?.data?.url ?? `https://reddit.com/r/${subreddit}` };
  }
}
