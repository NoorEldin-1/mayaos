import type { integrations, posts, Prisma } from "@prisma/client";

/** A connection with its tokens decrypted. Never return one from an endpoint: use `publicIntegration`. */
export type Connection = integrations;

/** Columns a provider fills after an authorization; tokens are plain text here. */
export interface AccountData {
  name: string;
  provider_identifier: string;
  username?: string | null;
  profile_picture?: string | null;
  access_token?: string | null;
  refresh_token?: string | null;
  token_expiration?: Date | null;
  refresh_token_expiration?: Date | null;
  additional_settings?: Prisma.InputJsonObject;
}

export interface Authorization extends AccountData {
  /** Every account shared in one Meta login. */
  accounts?: AccountData[];
  /** The token keeps every account ever shared, so the user picks which new ones to add. */
  systemUser?: boolean;
}

export interface PostData {
  content: string | null;
  post_id: string;
  media: { id?: string; url?: string; path?: string; is_video?: boolean }[];
  settings: Record<string, unknown>;
}

export interface PublishResult {
  id?: string | null;
  url?: string | null;
  /** Ids to check later, for networks that accept a post before processing it. */
  verify?: string[];
}

export interface PublishStatus {
  state: "published" | "processing" | "failed";
  reason?: string;
}

export interface PostMetrics {
  reach?: number;
  impressions?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  clicks?: number;
}

export abstract class Provider {
  abstract readonly identifier: string;
  abstract readonly name: string;

  abstract redirectUrl(state: string): string | Promise<string>;
  abstract handleCallback(params: Record<string, string>): Promise<Authorization>;
  abstract publish(connection: Connection, post: PostData): Promise<PublishResult>;

  async refreshToken(connection: Connection): Promise<Connection> {
    return connection;
  }

  publishStatus?(connection: Connection, publishId: string): Promise<PublishStatus>;

  async fetchInsights(_connection: Connection, _post: posts): Promise<PostMetrics | null> {
    return null;
  }

  insightsPlatform(): string {
    return this.identifier;
  }

  insightsAccountKey(connection: Pick<Connection, "id" | "provider_identifier">): string {
    return `${this.insightsPlatform()}:${connection.provider_identifier || connection.id}`;
  }
}
