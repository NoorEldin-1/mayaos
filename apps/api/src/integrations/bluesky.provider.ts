import sharp from "sharp";
import { fileContents } from "./files";
import type { IntegrationsService } from "./integrations.service";
import { bearer, call, expiry, getAs, GraphResponse, Json, postJson, postMedia } from "./meta/graph";
import { Authorization, Connection, PostData, Provider, PublishResult } from "./provider";

const XRPC = "https://bsky.social/xrpc";
const POST = "app.bsky.feed.post";
// Access tokens live about two hours.
const RENEW_AFTER = 90 * 60;
const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 1_000_000;

/** Bluesky has no redirect sign-in: people give their handle and an app password. */
export class BlueskyProvider extends Provider {
  readonly identifier = "bluesky";
  readonly name = "Bluesky";

  constructor(private readonly store: IntegrationsService) {
    super();
  }

  redirectUrl(): string {
    throw new Error("Bluesky connects with your handle and an app password.");
  }

  async handleCallback({ handle, app_password }: Record<string, string>): Promise<Authorization> {
    const session = checked(await postJson(null, `${XRPC}/com.atproto.server.createSession`, { identifier: handle, password: app_password }));
    if (!session.accessJwt || !session.did) throw new Error("Bluesky did not confirm this account. Try again.");
    const { json: profile } = await getAs(session.accessJwt, `${XRPC}/app.bsky.actor.getProfile`, { actor: session.did });
    return {
      name: profile.displayName || session.handle,
      username: session.handle,
      profile_picture: profile.avatar ?? null,
      provider_identifier: session.did,
      access_token: session.accessJwt,
      refresh_token: session.refreshJwt,
      token_expiration: expiry(RENEW_AFTER),
    };
  }

  async publish(connection: Connection, data: PostData): Promise<PublishResult> {
    const media = postMedia(data);
    if (media.some((m) => m.isVideo)) throw new Error("Bluesky posts from MayaOS support images only. Remove the video and try again.");
    if (media.length > MAX_IMAGES) throw new Error(`Bluesky allows up to ${MAX_IMAGES} images per post.`);
    const images: Json[] = [];
    for (const m of media) images.push(await this.upload(connection.access_token, m.url));
    const embed = images.length ? { embed: { $type: "app.bsky.embed.images", images } } : {};
    const { uri } = checked(await postJson(connection.access_token, `${XRPC}/com.atproto.repo.createRecord`, {
      repo: connection.provider_identifier, collection: POST, record: { $type: POST, text: data.content ?? "", createdAt: new Date().toISOString(), ...embed },
    }));
    return { id: uri, url: `https://bsky.app/profile/${connection.username}/post/${String(uri).split("/").pop()}` };
  }

  private async upload(token: string | null, url: string): Promise<Json> {
    const { data, info } = await fitImage(await fileContents(url));
    const { blob } = checked(await call(`${XRPC}/com.atproto.repo.uploadBlob`, { method: "POST", headers: { ...bearer(token), "Content-Type": "image/jpeg" }, body: new Uint8Array(data) }));
    return { image: blob, alt: "", aspectRatio: { width: info.width, height: info.height } };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const session = checked(await call(`${XRPC}/com.atproto.server.refreshSession`, { method: "POST", headers: bearer(connection.refresh_token) }));
    return this.store.save(connection.id, { access_token: session.accessJwt, refresh_token: session.refreshJwt, token_expiration: expiry(RENEW_AFTER) });
  }
}

/** A copy small enough for Bluesky. Encoding it again also drops the photo's location. */
async function fitImage(contents: Buffer) {
  for (const side of [2000, 1600, 1200, 800]) {
    const image = await sharp(contents)
      .rotate()
      .resize(side, side, { fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 85 })
      .toBuffer({ resolveWithObject: true })
      .catch(() => { throw new Error("Could not read the image. Use a JPG, PNG or WebP file."); });
    if (image.data.length <= MAX_IMAGE_BYTES) return image;
  }
  throw new Error("The image is too large for Bluesky.");
}

function checked(res: GraphResponse): Json {
  if (res.ok) return res.json;
  throw new Error(`Bluesky: ${res.json.message ?? `HTTP ${res.status}`}`);
}
