import type { Prisma } from "@prisma/client";
import { z } from "zod";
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

/** Called as soon as each part exists on the network, so a later failure does not lose its id. */
export interface Progress {
  campaign(id: string): Promise<unknown>;
  adSet(id: string): Promise<unknown>;
  ad(id: string, creativeId?: string): Promise<unknown>;
  /** Meta only: reach bought in advance for the ad set. */
  reservation(id: string): Promise<unknown>;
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

export const accountSettings = (accounts: AdAccount[], extra: object = {}): Prisma.InputJsonObject =>
  ({ ad_accounts: accounts, selected_ad_account_id: pickAccount(accounts), ...extra }) as unknown as Prisma.InputJsonObject;

export const notOrganic = (name: string): Error => new Error(`${name} is a paid-ads connection and does not publish organic posts.`);

export const accountsCacheKey = (integrationId: string): string => `ads-accounts:${integrationId}`;

export const toMinor = (amount: number): number => Math.round(amount * 100);

/** "2026-12-28 10:00:00" in UTC, the format the screens already read. */
export function timestamp(value: unknown): string | null {
  if (!value) return null;
  const date = new Date(value as string | number);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 19).replace("T", " ");
}

/** "BUDGET_EXCEEDED" to "Budget exceeded". */
export function sentence(code: string): string {
  const words = code.replace(/_/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The last 30 days, as dates. */
export function reportRange(): { from: string; to: string } {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return { from: day(Date.now() - 30 * 86_400_000), to: day(Date.now()) };
}

/** Leaves out what the user did not fill in. */
export function withValues<T extends object>(values: T): { [K in keyof T]?: NonNullable<T[K]> } {
  const filled = Object.entries(values).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length));
  return Object.fromEntries(filled) as { [K in keyof T]?: NonNullable<T[K]> };
}

export const places = z.array(z.object({ key: z.string().max(200), name: z.string().nullish() })).nullish();
export const countryCodes = z.array(z.string().length(2)).nullish();
export const moment = z.coerce.date().nullish();
export const endsAfterStart: [(d: { start_time?: Date | null; end_time?: Date | null }) => boolean, { path: string[]; message: string }] = [
  (d) => !d.start_time || !d.end_time || d.end_time > d.start_time,
  { path: ["end_time"], message: "The end time must be after the start time." },
];
