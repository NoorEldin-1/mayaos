import { Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { Db } from "../common/db";
import type { IntegrationsService } from "../integrations/integrations.service";
import { InstagramProvider } from "../integrations/meta/instagram.provider";
import { env, facebookGraph, get, Json, MetaApp, post } from "../integrations/meta/graph";
import type { AccountData, Authorization, Connection, PublishResult } from "../integrations/provider";
import { accountCheck, Contact, Messaging, Outgoing, pageInUse, readConversations, sendOneByOne, typingAction, unsubscribe } from "./messaging";

const DIRECT = "https://graph.instagram.com/v22.0";
const ACCOUNT_FIELDS = "messages,messaging_postbacks,messaging_seen,message_reactions,messaging_referral";
const settingsOf = (card: Pick<Connection, "additional_settings">) => (card.additional_settings ?? {}) as Json;
const viaFacebook = (card: Connection) => settingsOf(card).login === "facebook";
const pageOf = (card: Connection): string => String(settingsOf(card).page_id ?? "");

/** Inbox connection of an Instagram account, separate from the one that publishes. */
export class InstagramDmProvider extends InstagramProvider implements Messaging {
  readonly identifier = "instagram_dm";
  readonly name = "Instagram DM";
  readonly supportsPageInsights = false;
  protected readonly directScopes = "instagram_business_basic,instagram_business_manage_messages";
  protected readonly unifiedScopes =
    "instagram_basic,instagram_manage_messages,pages_show_list,pages_read_engagement,pages_manage_metadata,business_management";
  private readonly log = new Logger("instagram-dm");

  constructor(store: IntegrationsService, private readonly db: Db) {
    super(store);
  }

  protected app(): MetaApp {
    return {
      id: env("INSTAGRAM_DM_APP_ID", "INSTAGRAM_APP_ID", "FACEBOOK_APP_ID"),
      secret: env("INSTAGRAM_DM_APP_SECRET", "INSTAGRAM_APP_SECRET", "FACEBOOK_APP_SECRET"),
    };
  }

  protected configId(): string {
    return env("INSTAGRAM_DM_CONFIG_ID", "INSTAGRAM_CONFIG_ID");
  }

  protected promptLogin(): boolean {
    return env("INSTAGRAM_DM_PROMPT_LOGIN") === "true";
  }

  async handleCallback(params: Record<string, string>): Promise<Authorization> {
    const data = await super.handleCallback(params);
    // The direct login answers one account; a system user messages without a Page.
    if (!data.accounts || data.systemUser) return data;
    const accounts = data.accounts.filter((a) => a.additional_settings?.page_id);
    if (!accounts.length) {
      throw new Error(
        "Instagram DMs need the Instagram account to be linked to a Facebook Page you manage. Link it in Instagram (Settings → Account type and tools → Connect a Facebook Page), then connect again and select that Page.",
      );
    }
    return { ...accounts[0], accounts };
  }

  /** Subscribes the account and records its other ids: webhooks do not use the id the login returns. */
  async afterConnect(_account: AccountData, card: Connection): Promise<void> {
    const id = card.provider_identifier;
    const token = card.access_token ?? "";
    const base = this.base(card);
    if (!viaFacebook(card) || pageOf(card)) await this.subscribe(base, pageOf(card) || id, token, "messages");
    else if (!(await this.subscribe(base, id, token, ACCOUNT_FIELDS))) await this.subscribe(base, id, token, "messages");

    const found = await this.otherIds(card).catch(() => []);
    const settings = settingsOf(card);
    await this.store.save(card.id, {
      additional_settings: {
        ...settings,
        alt_ids: [...new Set<string>([...((settings.alt_ids as string[]) ?? []), ...found])],
        dm_subscribed_at: new Date().toISOString(),
      } as Prisma.InputJsonObject,
    });
  }

  private async subscribe(base: string, id: string, token: string, fields: string): Promise<boolean> {
    const res = await post(`${base}/${id}/subscribed_apps`, { subscribed_fields: fields, access_token: token }).catch(() => null);
    if (!res?.ok) this.log.error(`${id} could not subscribe to "${fields}": ${res?.json.error?.message ?? "no answer"}`);
    return res?.ok ?? false;
  }

  /** Our own account is the participant with our username, under the id webhooks use. */
  private async otherIds(card: Connection): Promise<string[]> {
    const res = await get(`${this.base(card)}/${card.provider_identifier}/conversations`, {
      fields: "participants", access_token: card.access_token ?? "", ...(viaFacebook(card) ? { platform: "instagram" } : {}),
    });
    const people = ((res.json.data as Json[]) ?? []).flatMap((c) => (c.participants?.data ?? []) as Json[]);
    return people.filter((p) => p.username && p.username === card.username && p.id).map((p) => String(p.id)).filter((id) => id !== card.provider_identifier);
  }

  async disconnect(card: Connection): Promise<void> {
    const page = pageOf(card);
    if (viaFacebook(card) && page) {
      if (!(await pageInUse(this.db, card.id, page))) await unsubscribe(facebookGraph(), page, card.access_token);
      return;
    }
    const id = card.provider_identifier;
    const shared = await this.db.integrations.count({ where: { id: { not: card.id }, identifier: this.identifier, provider_identifier: id } });
    if (!shared) await unsubscribe(this.base(card), id, card.access_token);
  }

  sendMessage(card: Connection, contact: Contact, message: Outgoing) {
    return sendOneByOne(this.messagesUrl(card), card.access_token, contact, message, { kind: "image" });
  }

  sendTyping(card: Connection, contact: Contact, typing: boolean): Promise<void> {
    return typingAction(this.messagesUrl(card), card.access_token, contact, typing);
  }

  recentMessages(card: Connection) {
    const ours = [card.provider_identifier, ...((settingsOf(card).alt_ids as unknown[]) ?? []).map(String)];
    return readConversations(
      `${this.base(card)}/${card.provider_identifier}/conversations`, card.access_token, viaFacebook(card) ? { platform: "instagram" } : {},
      (p) => ours.includes(String(p.id)) || (!!p.username && p.username === card.username),
    );
  }

  check(card: Connection) {
    return accountCheck(this.base(card), card.provider_identifier, card.access_token, (viaFacebook(card) && pageOf(card)) || card.provider_identifier);
  }

  private messagesUrl(card: Connection): string {
    return viaFacebook(card) ? `${facebookGraph()}/${pageOf(card) || card.provider_identifier}/messages` : `${DIRECT}/${card.provider_identifier}/messages`;
  }

  async contactProfile(card: Connection, contactId: string) {
    const { ok, json } = await get(`${this.base(card)}/${contactId}`, { fields: "name,username,profile_pic", access_token: card.access_token ?? "" });
    return ok ? { name: (json.username ?? json.name ?? null) as string | null, avatar: (json.profile_pic ?? null) as string | null, username: (json.username ?? null) as string | null } : { name: null, avatar: null };
  }

  /** Page tokens do not expire. */
  async refreshToken(card: Connection): Promise<Connection> {
    return viaFacebook(card) && !card.token_expiration ? card : super.refreshToken(card);
  }

  insightsPlatform(): string {
    return this.identifier;
  }

  async publish(): Promise<PublishResult> {
    throw new Error("Instagram DM is a messaging connection and does not publish posts.");
  }
}
