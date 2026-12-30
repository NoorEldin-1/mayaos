import { Injectable, Logger } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { accountsCacheKey, AdAccount, pickAccount, settingsOf } from "../ads/ads-network";
import { decryptString, encryptString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError } from "../common/http";
import { Cache } from "../common/redis";
import { PublishQueue } from "../posts/publish.queue";
import { CONNECTED, SERVED } from "../shared/connectors";
import { askTelegram } from "./channel-calls";
import { ADS, IntegrationsService, publicIntegration } from "./integrations.service";
import { META_CARDS, MetaGrantCheck } from "./meta/grant-check";
import { FacebookPage, mergePages, pagePicture } from "./meta/facebook.provider";
import type { AccountData, Authorization, Connection } from "./provider";
import { Registry } from "./registry";

const FACEBOOK = ["facebook", "facebook_page_insights"];
const PENDING_SECONDS = 1800;

interface Pending {
  identifier: string;
  accounts: AccountData[];
}
export type Outcome = { success?: string; error?: string; warning?: string };

/** Turns an authorization into connection cards. */
@Injectable()
export class ConnectService {
  private readonly log = new Logger("connect");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly registry: Registry, private readonly store: IntegrationsService, private readonly grants: MetaGrantCheck, private readonly queue: PublishQueue) {}

  async complete(organizationId: string, userId: string, identifier: string, params: Record<string, string>): Promise<Outcome> {
    const provider = this.registry.get(identifier);
    const { accounts, systemUser, ...data }: Authorization = await provider.handleCallback(params);
    let outcome: Outcome;
    if (accounts && systemUser) outcome = await this.stage(organizationId, userId, identifier, accounts);
    else if (FACEBOOK.includes(identifier)) {
      await this.syncFacebookSiblings(organizationId, identifier, data);
      outcome = await this.facebookPages(organizationId, identifier, data);
    } else outcome = await this.upsert(organizationId, identifier, accounts ?? [data]);
    if (provider.service) await this.settleIn(organizationId, identifier, data.provider_identifier);
    if (!META_CARDS.includes(identifier)) return outcome;
    // Only advice: it must never make a good connection look failed.
    const broken = await this.grants.run(organizationId).catch(() => []);
    if (!broken.length) return outcome;
    const names = broken.map((c) => `${this.registry.has(c.identifier) ? this.registry.get(c.identifier).name : c.identifier} · ${c.name}`).join(", ");
    const warning =
      `This Meta login removed access for: ${names}. Their cards are marked "Needs reconnect". ` +
      'Connect any Meta card again and tick those Pages and Instagram accounts too, or choose "All current and future" Pages and Instagram accounts.';
    return { ...outcome, warning };
  }

  /** What an app is connected for starts now, not at the next round. */
  private async settleIn(organizationId: string, identifier: string, account: string): Promise<void> {
    // A workspace has one account in each of these. Several mailboxes are fine.
    if (identifier === "zoom" || identifier === "zoho" || CONNECTED.includes(identifier)) {
      const others = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier, provider_identifier: { not: account } } });
      for (const other of others) await this.remove(other);
    }
    const start = (name: string, data: object) => this.queue.queue.add(name, data, { attempts: 3, backoff: { type: "exponential", delay: 10_000 } });
    if (identifier === "google" || identifier === "outlook") {
      const mailbox = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: identifier === "google" ? "gmail" : "outlook", provider_identifier: account, disabled: false } });
      if (mailbox) await start("mail-read", { cardId: mailbox.id });
    }
    if (identifier === "google") await start("google-meet", { organizationId });
    if (identifier === "zoho") await start("zoho-pull", { organizationId });
  }

  async pending(organizationId: string, userId: string) {
    const pending = await this.readPending(organizationId, userId);
    if (!pending) return null;
    const removed = await this.db.integrations.findMany({
      where: { organization_id: organizationId, identifier: pending.identifier, deleted_at: { not: null } },
      select: { provider_identifier: true },
    });
    return {
      identifier: pending.identifier,
      label: this.registry.get(pending.identifier).name,
      accounts: pending.accounts.map((a) => ({
        id: a.provider_identifier,
        username: /^\d+$/.test(a.username ?? "") ? null : (a.username ?? null),
        name: a.name,
        picture: a.profile_picture ?? null,
        previously_removed: removed.some((r) => r.provider_identifier === a.provider_identifier),
      })),
    };
  }

  async confirm(organizationId: string, userId: string, ids: string[]): Promise<string> {
    const pending = await this.readPending(organizationId, userId);
    await this.discard(organizationId, userId);
    if (!pending) throw new ApiError(410, "Nothing to add — connect again.");
    const chosen = pending.accounts.filter((a) => ids.includes(a.provider_identifier));
    if (!chosen.length) return "No accounts added.";
    return (await this.upsert(organizationId, pending.identifier, chosen)).success!;
  }

  discard(organizationId: string, userId: string): Promise<void> {
    return this.cache.forget(pendingKey(organizationId, userId));
  }

  /** Removing a card deletes its tokens and, when nothing else reports on the account, its stored insights. */
  async remove(row: integrations): Promise<void> {
    const provider = this.registry.has(row.identifier) ? this.registry.get(row.identifier) : null;
    const key = provider?.insightsAccountKey(row);
    // The card goes away even when the network does not answer.
    if (provider) await (async () => provider.disconnect(this.store.open(row)))().catch((e: Error) => this.log.warn(`${row.identifier} disconnect failed: ${e.message}`));
    if (row.identifier === "telegram" && row.access_token) await (async () => askTelegram(this.store.open(row).access_token!, "deleteWebhook"))().catch((e: Error) => this.log.warn(`telegram ${row.id}: ${e.message}`));
    await this.db.integrations.update({
      where: { id: row.id },
      // The settings hold Page tokens too, so they go with the rest.
      data: { deleted_at: new Date(), access_token: null, refresh_token: null, token_expiration: null, refresh_token_expiration: null, additional_settings: {} },
    });
    if (row.identifier === "google") {
      // The mailbox came with this sign-in, so it goes with it.
      const mailbox = await this.db.integrations.findFirst({ where: { organization_id: row.organization_id, identifier: "gmail", provider_identifier: row.provider_identifier, additional_settings: { path: ["from"], equals: "google" } } });
      if (mailbox) await this.remove(mailbox);
    }
    if (!key || SERVED.includes(row.identifier)) return;
    const others = await this.db.integrations.findMany({ where: { id: { not: row.id } } });
    const reported = others.some((o) => this.registry.has(o.identifier) && this.registry.get(o.identifier).insightsAccountKey(o) === key);
    if (!reported) await this.db.page_metrics.deleteMany({ where: { account_key: key } });
  }

  /** An account that already has a card (even a removed one) gets that card back. */
  async saveCard(organizationId: string, identifier: string, account: AccountData): Promise<Connection & { reconnected: boolean }> {
    const existing = await this.db.integrations.findFirst({
      where: { organization_id: organizationId, identifier, provider_identifier: account.provider_identifier, deleted_at: undefined },
      orderBy: [{ deleted_at: { sort: "desc", nulls: "first" } }, { updated_at: "desc" }],
    });
    if (existing && ADS.includes(identifier)) {
      const accounts = (account.additional_settings?.ad_accounts ?? []) as unknown as AdAccount[];
      const selected = pickAccount(accounts, settingsOf(existing).selected_ad_account_id);
      account = { ...account, additional_settings: { ...account.additional_settings, selected_ad_account_id: selected } };
      await this.cache.forget(accountsCacheKey(existing.id));
    }
    const card = existing
      ? await this.store.save(existing.id, { ...account, disabled: false, deleted_at: null })
      : await this.store.create(organizationId, identifier, account);
    // A bot, a number or an email service is no provider of ours.
    if (this.registry.has(identifier)) await this.registry.get(identifier).afterConnect(account, card);
    return { ...card, reconnected: !!existing };
  }

  private async upsert(organizationId: string, identifier: string, accounts: AccountData[]): Promise<Outcome> {
    const label = this.registry.get(identifier).name;
    const added: string[] = [];
    const refreshed: string[] = [];
    for (const account of accounts) {
      const { reconnected } = await this.saveCard(organizationId, identifier, account);
      (reconnected ? refreshed : added).push(displayName(account));
    }
    const parts = [added.length && `${label} connected for ${added.join(", ")}.`, refreshed.length && `Reconnected: ${refreshed.join(", ")}.`];
    return { success: parts.filter(Boolean).join(" ") };
  }

  /**
   * A system-user token lists every account ever shared with the app, not what was ticked now.
   * Existing cards get the new token; the user chooses among the rest.
   */
  private async stage(organizationId: string, userId: string, identifier: string, accounts: AccountData[]): Promise<Outcome> {
    const label = this.registry.get(identifier).name;
    const hidden = (process.env.META_HIDDEN_ACCOUNTS ?? "").split(",").map((v) => v.trim());
    const refreshed: string[] = [];
    const waiting: AccountData[] = [];
    for (const account of accounts) {
      const card = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier, provider_identifier: account.provider_identifier } });
      if (card) {
        await this.registry.get(identifier).afterConnect(account, await this.store.save(card.id, account));
        refreshed.push(displayName(account));
      } else if (!hidden.includes(account.provider_identifier)) waiting.push(account);
    }
    if (waiting.length) {
      const payload: Pending = { identifier, accounts: waiting };
      await this.cache.put(pendingKey(organizationId, userId), encryptString(JSON.stringify(payload)), PENDING_SECONDS);
    }
    const message = refreshed.length ? `${label} reconnected: ${refreshed.join(", ")}.` : `${label}: signed in.`;
    return { success: waiting.length ? `${message} Choose which new accounts to add.` : message };
  }

  /** Meta makes people tick their connected Pages again on every login: only new ones get a card. */
  private async facebookPages(organizationId: string, identifier: string, data: AccountData): Promise<Outcome> {
    const label = this.registry.get(identifier).name;
    const cards = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier } });
    const connected = new Set(cards.map((c) => String((c.additional_settings as { selected_page_id?: string } | null)?.selected_page_id ?? c.username)));
    const all = (data.additional_settings?.pages ?? []) as unknown as FacebookPage[];
    // The login replaced the older tokens of these cards, so refresh them as well.
    for (const card of cards.filter((c) => c.provider_identifier === data.provider_identifier)) await this.refreshGrant(card, data, all);
    const pages = all.filter((p) => !connected.has(String(p.id)));
    if (!pages.length) {
      return { error: `Every Page in that authorization already has a ${label} connection — nothing new to add. Remove an existing card first if you meant to replace it.` };
    }
    for (const page of pages) {
      await this.store.create(organizationId, identifier, {
        ...data,
        name: page.name ?? page.id,
        username: page.id,
        profile_picture: pagePicture(page) ?? data.profile_picture,
        additional_settings: { ...data.additional_settings, selected_page_id: page.id },
      });
    }
    const names = pages.map((p) => p.name ?? p.id).join(", ");
    return { success: pages.length === 1 ? `${label} connected for ${names}.` : `${label} connected for ${pages.length} Pages: ${names}.` };
  }

  /** Facebook keeps one grant per user: this login just killed the tokens of the other card type. */
  private async syncFacebookSiblings(organizationId: string, identifier: string, data: AccountData): Promise<void> {
    const pages = (data.additional_settings?.pages ?? []) as unknown as FacebookPage[];
    if (!pages.length) return;
    const siblings = await this.db.integrations.findMany({
      where: { organization_id: organizationId, identifier: { in: FACEBOOK.filter((i) => i !== identifier) }, provider_identifier: data.provider_identifier },
    });
    for (const sibling of siblings) await this.refreshGrant(sibling, data, pages);
  }

  private async refreshGrant(card: integrations, data: AccountData, pages: FacebookPage[]): Promise<Connection> {
    const settings = (card.additional_settings ?? {}) as Prisma.JsonObject;
    return this.store.save(card.id, {
      access_token: data.access_token,
      token_expiration: data.token_expiration,
      additional_settings: { ...settings, pages: mergePages(settings.pages as unknown as FacebookPage[], pages) } as unknown as Prisma.InputJsonObject,
    });
  }

  private async readPending(organizationId: string, userId: string): Promise<Pending | null> {
    const raw = await this.cache.get<string>(pendingKey(organizationId, userId));
    if (!raw) return null;
    try {
      const pending = JSON.parse(decryptString(raw)) as Pending;
      for (const a of pending.accounts) if (a.token_expiration) a.token_expiration = new Date(a.token_expiration);
      return pending;
    } catch (e) {
      this.log.warn(`Unreadable pending accounts: ${(e as Error).message}`);
      return null;
    }
  }
}

const pendingKey = (organizationId: string, userId: string) => `integrations:pending:${organizationId}:${userId}`;

/** Facebook Pages use their numeric id as username; show the name instead. */
const displayName = (a: AccountData): string => (a.username && !/^\d+$/.test(a.username) ? a.username : a.name || a.provider_identifier);

/** Kinds of Meta access a card lost ("page", "instagram", "token"), or null when it is fine. */
export function cardPayload(row: integrations) {
  const lost = (row.additional_settings as { meta_access_lost?: { missing?: string[] } } | null)?.meta_access_lost?.missing;
  return { ...publicIntegration(row), needs_reconnect: lost?.length ? lost : row.status === "expired" ? ["token"] : null };
}
