import { Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { Db } from "../common/db";
import type { IntegrationsService } from "../integrations/integrations.service";
import { FacebookPage, pagePicture, systemUserPages, userPages } from "../integrations/meta/facebook.provider";
import { callbackUrl, debugToken, dialogUrl, env, exchangeCode, extendToken, facebookGraph, get, Json, MetaApp, post, requireApp } from "../integrations/meta/graph";
import { AccountData, Authorization, Connection, Provider, PublishResult } from "../integrations/provider";
import { accountCheck, Contact, Messaging, Outgoing, pageInUse, readConversations, sendOneByOne, typingAction, unsubscribe } from "./messaging";

const SCOPES = "pages_show_list,pages_messaging,pages_manage_metadata,pages_read_engagement";

/** Inbox connection of a Facebook Page, separate from the one that publishes. */
export class MessengerProvider extends Provider implements Messaging {
  readonly identifier = "messenger";
  readonly name = "Messenger";
  private readonly log = new Logger("messenger");

  constructor(private readonly store: IntegrationsService, private readonly db: Db) {
    super();
  }

  private app(): MetaApp {
    return { id: env("MESSENGER_APP_ID", "FACEBOOK_APP_ID"), secret: env("MESSENGER_APP_SECRET", "FACEBOOK_APP_SECRET") };
  }

  redirectUrl(state: string): string {
    return dialogUrl(requireApp(this.app(), this.name), callbackUrl(this.identifier), state, SCOPES, env("MESSENGER_CONFIG_ID"));
  }

  async handleCallback({ code }: Record<string, string>): Promise<Authorization> {
    const app = requireApp(this.app(), this.name);
    const short = await exchangeCode(app, callbackUrl(this.identifier), code);
    if ((await debugToken(app, short.token))?.type === "SYSTEM_USER") return this.systemUser(short.token);
    const { token } = await extendToken(app, short.token);
    const pages = await userPages(app, token);
    if (!pages.length) throw new Error("No Facebook Page found. You must be an admin of a Page to connect Messenger.");
    // Messaging is granted Page by Page: any other Page can neither receive nor send.
    const scopes = ((await debugToken(app, token))?.granular_scopes ?? []) as Json[];
    const granted = scopes.filter((s) => s.scope === "pages_messaging").flatMap((s) => (s.target_ids ?? []).map(String));
    const usable = pages.filter((p) => p.access_token && (!granted.length || granted.includes(String(p.id))));
    if (!usable.length) throw new Error("You did not grant messaging access to any Page. Reconnect and tick the Page you want to receive messages for.");
    // A Page without a subscription receives nothing, so a failure must stop the connection.
    for (const page of usable) await this.subscribe(String(page.id), page.access_token!);
    const accounts = usable.map((p) => account(p, { user_token: token, pages: usable as unknown as Prisma.InputJsonArray }));
    return { ...accounts[0], accounts };
  }

  private async systemUser(token: string): Promise<Authorization> {
    const pages = await systemUserPages(token);
    if (!pages.length) {
      throw new Error("No Facebook Page was shared. Connect again and select your Page. With this login Meta only lists Pages that belong to a business portfolio.");
    }
    const accounts = pages.map((p) => account(p, { login: "system_user", user_token: token, pages: [p as unknown as Prisma.InputJsonObject] }));
    return { ...accounts[0], accounts, systemUser: true };
  }

  /** Pages of a system user are subscribed once the user has chosen them. */
  async afterConnect(_account: AccountData, card: Connection): Promise<void> {
    if ((card.additional_settings as Json | null)?.login !== "system_user") return;
    await this.subscribe(card.provider_identifier, card.access_token!).catch((e: Error) => this.log.error(`Page ${card.provider_identifier} receives no messages: ${e.message}`));
  }

  private async subscribe(pageId: string, token: string): Promise<void> {
    const res = await post(`${facebookGraph()}/${pageId}/subscribed_apps`, { subscribed_fields: "messages,messaging_postbacks,message_reads", access_token: token });
    if (!res.ok) throw new Error(`Could not subscribe this Page to message notifications: ${res.json.error?.message ?? "unknown error"}`);
  }

  async disconnect(card: Connection): Promise<void> {
    if (!(await pageInUse(this.db, card.id, card.provider_identifier))) await unsubscribe(facebookGraph(), card.provider_identifier, card.access_token);
  }

  sendMessage(card: Connection, contact: Contact, message: Outgoing) {
    return sendOneByOne(this.messagesUrl(card), card.access_token, contact, message, { kind: "file", reusable: true, extra: { messaging_type: "RESPONSE" } });
  }

  sendTyping(card: Connection, contact: Contact, typing: boolean): Promise<void> {
    return typingAction(this.messagesUrl(card), card.access_token, contact, typing);
  }

  recentMessages(card: Connection) {
    return readConversations(`${facebookGraph()}/${card.provider_identifier}/conversations`, card.access_token, {}, (p) => String(p.id) === card.provider_identifier);
  }

  check(card: Connection) {
    return accountCheck(facebookGraph(), card.provider_identifier, card.access_token);
  }

  private messagesUrl(card: Connection): string {
    return `${facebookGraph()}/${card.provider_identifier}/messages`;
  }

  /** The profile API needs Advanced Access; the Page's conversations give the name without it. */
  async contactProfile(card: Connection, contactId: string) {
    const access_token = card.access_token ?? "";
    const res = await get(`${facebookGraph()}/${contactId}`, { fields: "name,profile_pic", access_token });
    if (res.ok) return { name: (res.json.name as string) ?? null, avatar: (res.json.profile_pic as string) ?? null };
    const list = await get(`${facebookGraph()}/${card.provider_identifier}/conversations`, { fields: "participants", user_id: contactId, access_token });
    const people = ((list.json.data as Json[]) ?? []).flatMap((c) => (c.participants?.data ?? []) as Json[]);
    return { name: (people.find((p) => String(p.id) === contactId)?.name as string) ?? null, avatar: null };
  }

  async refreshToken(card: Connection): Promise<Connection> {
    const settings = (card.additional_settings ?? {}) as Prisma.JsonObject;
    if (!settings.user_token || settings.login === "system_user") return card;
    const { token } = await extendToken(this.app(), String(settings.user_token));
    const pages = await userPages(this.app(), token);
    const page = pages.find((p) => String(p.id) === card.provider_identifier);
    return this.store.save(card.id, {
      ...(page?.access_token ? { access_token: page.access_token } : {}),
      additional_settings: { ...settings, user_token: token, pages } as unknown as Prisma.InputJsonObject,
    });
  }

  async publish(): Promise<PublishResult> {
    throw new Error("Messenger is a messaging connection and does not publish posts.");
  }
}

/** The webhook names the Page, and the Page token is what sends messages. */
const account = (page: FacebookPage, settings: Prisma.InputJsonObject): AccountData => ({
  name: page.name ?? "Messenger",
  username: String(page.id),
  profile_picture: pagePicture(page),
  provider_identifier: String(page.id),
  access_token: page.access_token,
  token_expiration: null,
  additional_settings: { ...settings, selected_page_id: String(page.id) },
});
