import type { Connection, Provider } from "../integrations/provider";

export type AdStatus = "ACTIVE" | "PAUSED";

export interface AdAccount {
  id: string;
  account_id: string;
  name: string;
  currency: string | null;
  timezone?: string | null;
  account_status: number;
  [extra: string]: unknown;
}

/** A campaign as the network reports it; budgets are in minor units (cents). */
export interface RemoteCampaign {
  id: string;
  name: string;
  status: string;
  effective_status: string | null;
  objective: string | null;
  buying_type: string | null;
  daily_budget: number | null;
  lifetime_budget: number | null;
  currency?: string | null;
  created_time: string | null;
  updated_time: string | null;
}

/** A paid-ads connection. Every call expects a connection with a working token. */
export interface AdsNetwork extends Provider {
  /** Value of `ad_campaigns.provider`. */
  readonly campaignProvider: string;
  fresh(connection: Connection): Promise<Connection>;
  fetchAdAccounts(connection: Connection): Promise<AdAccount[]>;
  campaigns(connection: Connection, accountId: string): Promise<RemoteCampaign[]>;
  /** `adSetIds` are ad sets created here that are still paused: they must start with the campaign. */
  setStatus(connection: Connection, accountId: string, campaignId: string, status: AdStatus, adSetIds: string[]): Promise<void>;
  insights(connection: Connection, accountId: string, campaignId: string): Promise<Record<string, number>>;
  /** Answers a message when the network cannot delete and only paused the campaign. */
  remove(connection: Connection, accountId: string, campaignId: string): Promise<string | null>;
}

export interface AdsSettings {
  ad_accounts?: AdAccount[];
  selected_ad_account_id?: string | null;
  ads_api_error?: string | null;
}

export const settingsOf = (card: { additional_settings: unknown }): AdsSettings => (card.additional_settings ?? {}) as AdsSettings;

/** Keeps the account the user picked while it still exists. */
export function pickAccount(accounts: AdAccount[], chosen?: string | null): string | null {
  return accounts.find((a) => a.id === chosen)?.id ?? accounts[0]?.id ?? null;
}

export const accountsCacheKey = (integrationId: string): string => `ads-accounts:${integrationId}`;

export const toMinor = (amount: number): number => Math.round(amount * 100);

/** "2026-12-28 10:00:00" in UTC, the format the screens already read. */
export function timestamp(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace("T", " ");
}
