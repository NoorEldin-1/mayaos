import { Injectable } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { cuid, decryptString, encryptString } from "../common/crypto";
import { Db } from "../common/db";
import { Cache } from "../common/redis";
import { CONNECTED, SERVED } from "../shared/connectors";
import type { AccountData, Connection } from "./provider";
import type { Verdict } from "./verdict";

export const ADS = ["meta_ads", "tiktok_ads", "linkedin_ads", "google_ads", "twitter_ads"];
export const MESSAGING = ["messenger", "instagram_dm", "whatsapp", "telegram", "twilio_sms", "twilio_voice", "gmail", "outlook", "sendgrid", "x_dm"];
export const INSIGHTS = [
  "facebook_page_insights", "instagram_page_insights", "threads_page_insights", "youtube_page_insights",
  "linkedin_page_insights", "tiktok_page_insights", "twitter_page_insights",
];
export const NON_ORGANIC = [...ADS, ...MESSAGING, ...INSIGHTS, ...CONNECTED, ...SERVED];

/** What the browser may see: no tokens and no provider settings (they hold page tokens). */
export function publicIntegration<T extends integrations>(row: T): Omit<T, "access_token" | "refresh_token" | "additional_settings"> {
  const { access_token: _a, refresh_token: _r, additional_settings: _s, ...rest } = row;
  return rest;
}

const encrypted = (value: string | null | undefined) => (value ? encryptString(value) : value);

function sealed<T extends Partial<AccountData>>(data: T): T {
  const out = { ...data };
  if ("access_token" in out) out.access_token = encrypted(out.access_token);
  if ("refresh_token" in out) out.refresh_token = encrypted(out.refresh_token);
  return out;
}

const HEALTHY = { status: "connected", error_code: null, last_error: null };

/** The only place that reads or writes stored tokens. */
@Injectable()
export class IntegrationsService {
  constructor(private readonly db: Db, private readonly cache: Cache) {}

  open(row: integrations): Connection {
    return {
      ...row,
      access_token: row.access_token && decryptString(row.access_token),
      refresh_token: row.refresh_token && decryptString(row.refresh_token),
    };
  }

  async find(id: string): Promise<Connection | null> {
    const row = await this.db.integrations.findUnique({ where: { id } });
    return row && !row.deleted_at ? this.open(row) : null;
  }

  /** One network account can be connected in several workspaces that share a single grant. */
  async shareTokens(identifier: string, account: AccountData, exceptId?: string): Promise<void> {
    const { access_token, refresh_token, token_expiration } = account;
    if (!account.provider_identifier || !access_token) return;
    await this.db.integrations.updateMany({
      where: { identifier, provider_identifier: account.provider_identifier, deleted_at: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
      data: { ...sealed({ access_token, refresh_token, token_expiration }), ...HEALTHY },
    });
  }

  async create(organizationId: string, identifier: string, data: AccountData): Promise<Connection> {
    return this.open(await this.db.integrations.create({ data: { id: cuid(), organization_id: organizationId, identifier, ...sealed(data) } }));
  }

  async save(id: string, data: Partial<AccountData> & { disabled?: boolean; deleted_at?: Date | null }): Promise<Connection> {
    return this.open(await this.db.integrations.update({ where: { id }, data: { ...sealed(data), ...(data.access_token ? HEALTHY : {}) } }));
  }

  /** The card of this account, also when it was removed before, or a new one. */
  async land(organizationId: string, identifier: string, account: AccountData): Promise<Connection> {
    const old = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier, provider_identifier: account.provider_identifier, deleted_at: undefined }, orderBy: [{ deleted_at: { sort: "desc", nulls: "first" } }, { updated_at: "desc" }] });
    if (!old) return this.create(organizationId, identifier, account);
    return this.save(old.id, { ...account, additional_settings: { ...((old.additional_settings ?? {}) as Prisma.JsonObject), ...account.additional_settings } as Prisma.InputJsonObject, disabled: false, deleted_at: null });
  }

  /** Whoever comes second waits for the first. Null when that took too long. */
  async once<T>(id: string, work: () => Promise<T>): Promise<T | null> {
    for (let i = 0; i < 150; i++) {
      // An empty answer of the work must not look like a lock that is taken.
      const done = await this.cache.withLock(`token:${id}`, 45, async () => ({ value: await work() }));
      if (done) return done.value;
      await new Promise((r) => setTimeout(r, 200));
    }
    return null;
  }

  /** Writes down how the connection is doing. Null: it works. Answers whether it just died. */
  async settle(row: Pick<integrations, "id" | "status">, verdict: Verdict | null): Promise<boolean> {
    if (!verdict) {
      await this.db.integrations.updateMany({ where: { id: row.id }, data: { ...HEALTHY, checked_at: new Date() } });
      return false;
    }
    await this.db.integrations.updateMany({ where: { id: row.id }, data: { error_code: verdict.code, last_error: verdict.message, checked_at: new Date() } });
    // Only the first one to notice tells the people.
    return verdict.fatal && (await this.db.integrations.updateMany({ where: { id: row.id, status: "connected" }, data: { status: "expired" } })).count > 0;
  }
}
