import type { IntegrationsService } from "./integrations.service";
import { bearer, call, expiry, getAs, GraphResponse, Json, postJson } from "./meta/graph";
import { Authorization, Connection, PostData, Provider, PublishResult } from "./provider";

const XRPC = "https://bsky.social/xrpc";
const POST = "app.bsky.feed.post";
// Access tokens live about two hours.
const RENEW_AFTER = 90 * 60;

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
    const { uri } = checked(await postJson(connection.access_token, `${XRPC}/com.atproto.repo.createRecord`, {
      repo: connection.provider_identifier, collection: POST, record: { $type: POST, text: data.content ?? "", createdAt: new Date().toISOString() },
    }));
    return { id: uri, url: `https://bsky.app/profile/${connection.username}/post/${String(uri).split("/").pop()}` };
  }

  async refreshToken(connection: Connection): Promise<Connection> {
    if (!connection.refresh_token) return connection;
    const session = checked(await call(`${XRPC}/com.atproto.server.refreshSession`, { method: "POST", headers: bearer(connection.refresh_token) }));
    return this.store.save(connection.id, { access_token: session.accessJwt, refresh_token: session.refreshJwt, token_expiration: expiry(RENEW_AFTER) });
  }
}

function checked(res: GraphResponse): Json {
  if (res.ok) return res.json;
  throw new Error(`Bluesky: ${res.json.message ?? `HTTP ${res.status}`}`);
}
