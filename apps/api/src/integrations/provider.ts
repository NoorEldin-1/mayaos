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
  saves?: number;
  video_views?: number;
  /** How many of each kind, where the network tells them apart. */
  reactions_breakdown?: Record<string, number>;
}

export type CardFormat = "number" | "percent" | "decimal" | "duration_ms" | "duration_min" | "duration_sec";
export interface ExtraCard {
  key: string;
  label: string;
  value: number;
  format: CardFormat;
}
export type Breakdown = { key: string; label: string } & (
  | { type: "bar"; rows: { label: string; value: number }[] }
  | { type: "table"; columns: string[]; records: (string | number)[][] }
);
export interface DailyMetrics {
  date: string;
  reach: number;
  impressions: number;
  engagement: number;
  profile_views: number;
}
export interface PageInsights {
  /** A metric that could not be read is left out, so the stored value is shown instead of a zero. */
  totals: Partial<Omit<DailyMetrics, "date">> & { followers?: number };
  counters?: Record<string, number>;
  daily: DailyMetrics[];
  note?: string | null;
  extra: ExtraCard[];
  breakdowns: Breakdown[];
  partial?: boolean;
  unavailable?: { reason: string; message: string; retry_at: string | null } | null;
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

  /** Not a network to post on: it is connected under "Apps". */
  readonly service: boolean = false;

  /** Whether account insights work with the permissions this connection asks for. */
  readonly supportsPageInsights: boolean = false;
  /** Shown as is when they do not. */
  readonly pageInsightsRequirement: string = "This platform does not expose page insights with the permissions this app currently holds.";
  /** Lifetime counters (key to label) shown instead of the shared numbers. */
  readonly insightsCounters: Record<string, string> = {};
  /** Numbers of the period shown next to the counters. */
  readonly insightsPeriodKpis: Record<string, string> = {};

  async fetchPageInsights(_connection: Connection, _from: Date, _to: Date): Promise<PageInsights | null> {
    return null;
  }

  /** Runs after a card is created or connected again. */
  async afterConnect(_account: AccountData, _card: Connection): Promise<void> {}

  /** Runs before a card is removed, while its token still works. */
  async disconnect(_card: Connection): Promise<void> {}

  insightsPlatform(): string {
    return this.identifier;
  }

  insightsAccountKey(connection: Connection): string {
    return `${this.insightsPlatform()}:${connection.provider_identifier || connection.id}`;
  }
}
