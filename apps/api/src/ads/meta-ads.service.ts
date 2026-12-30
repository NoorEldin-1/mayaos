import { Injectable } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { sha256 } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, found } from "../common/http";
import { Cache } from "../common/redis";
import { ConnectService } from "../integrations/connect.service";
import { IntegrationsService } from "../integrations/integrations.service";
import { Registry } from "../integrations/registry";
import { AccountsView, viewOf } from "./accounts-view";
import { AdsManagerService, remote } from "./ads-manager.service";
import { AdStatus, settingsOf } from "./ads-network";
import type { MetaAdsProvider, MetaCampaign } from "./meta-ads.provider";

/** Any of these logins may hold ad accounts; the first one listed is preferred. */
const LOGINS = ["meta_ads", "facebook", "instagram", "threads"];
const ACCOUNTS_SECONDS = 300;
const CONNECT_FIRST = "Connect a Meta account first.";
const WITH_ADS = { ad_sets: { include: { ads: true } } };
type Campaign = Prisma.ad_campaignsGetPayload<{ include: typeof WITH_ADS }>;

/** Ads on Facebook, Instagram and Threads, over every Meta login of the organization. */
@Injectable()
export class MetaAdsService {
  constructor(
    private readonly db: Db,
    private readonly cache: Cache,
    private readonly store: IntegrationsService,
    private readonly connect: ConnectService,
    private readonly registry: Registry,
    private readonly ads: AdsManagerService,
  ) {}

  get network(): MetaAdsProvider {
    return this.registry.get("meta_ads") as MetaAdsProvider;
  }

  async status(organizationId: string, refresh: boolean) {
    const cards = await this.cards(organizationId);
    if (!cards.length) return { connected: false };
    return {
      connected: true,
      has_ads_connection: cards.some((c) => c.identifier === "meta_ads"),
      connections: cards.map((c) => ({ id: c.id, name: c.name, type: c.identifier })),
      ad_accounts: await this.accounts(cards, refresh),
      selected_account: selected(cards),
    };
  }

  async select(organizationId: string, accountId: string) {
    const [primary] = await this.connected(organizationId);
    await this.usable(organizationId, accountId, "That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.");
    const additional_settings = { ...(primary.additional_settings as Prisma.JsonObject | null), selected_ad_account_id: accountId };
    await this.db.integrations.update({ where: { id: primary.id }, data: { additional_settings } });
    return { selected_account: accountId };
  }

  async disconnect(organizationId: string) {
    const card = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: "meta_ads" }, orderBy: { created_at: "asc" } });
    if (card) await this.connect.remove(card);
    return { message: "Meta Ads disconnected." };
  }

  /** The login that owns an ad account, for creating on it. */
  async openForCreate(organizationId: string, requested?: string | null) {
    const accountId = requested ?? selected(await this.connected(organizationId));
    if (!accountId) throw new ApiError(422, "No ad account selected.");
    const { card, token } = await this.usable(organizationId, accountId, "This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.");
    return { accountId, card, token };
  }

  /** Every ad account the logins can reach, and the chosen one. Nothing when no login is connected. */
  async reachable(organizationId: string): Promise<{ connected: boolean; accounts: AccountsView[]; selected: string | null }> {
    const cards = await this.cards(organizationId);
    return { connected: cards.length > 0, accounts: cards.length ? await this.accounts(cards) : [], selected: selected(cards) };
  }

  /** The Page that ads appear from: the one chosen for posts, else the first the ads login has. */
  async pageId(organizationId: string, token: string): Promise<string | null> {
    const cards = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: "facebook", disabled: false }, orderBy: { created_at: "asc" } });
    const chosen = cards.map((c) => (c.additional_settings as { selected_page_id?: string | number | null } | null)?.selected_page_id).find(Boolean);
    return chosen ? String(chosen) : ((await this.network.pages(token).catch(() => []))[0]?.id ?? null);
  }

  /** The login that may change a campaign on Meta; null when it is gone. */
  async tokenOf(campaign: Pick<Campaign, "organization_id" | "integration_id">): Promise<string | null> {
    const card = await this.cardOf(campaign);
    return card ? this.token(card) : null;
  }

  async instagramAccounts(organizationId: string, requested?: string | null) {
    const cards = await this.connected(organizationId);
    const accountId = requested ?? selected(cards);
    if (!accountId) throw new ApiError(422, "No ad account selected.");
    const account = await this.account(cards, accountId);
    const card = cards.find((c) => c.id === account?.integration_id && !c.disabled) ?? cards[0];
    return remote(() => this.network.instagramAccounts(this.token(card), accountId));
  }

  async searchPlaces(organizationId: string, query: string) {
    const [card] = await this.connected(organizationId);
    return remote(() => this.network.searchPlaces(this.token(card), query));
  }

  async create(data: Prisma.ad_campaignsCreateInput, token: string, input: MetaCampaign): Promise<Campaign> {
    const row = await this.ads.record(data, (saved) => this.network.create(token, input, saved));
    if (!input.reservation) return row;
    // A reservation is paid for in advance, so Meta starts it by itself on its date.
    await this.mark(row.id, "ACTIVE");
    return this.campaign(row.organization_id, row.id);
  }

  list(organizationId: string): Promise<Campaign[]> {
    return this.db.ad_campaigns.findMany({ where: { organization_id: organizationId, provider: "meta" }, include: WITH_ADS, orderBy: { created_at: "desc" } });
  }

  async campaign(organizationId: string, id: string): Promise<Campaign> {
    return found(await this.db.ad_campaigns.findFirst({ where: { id, organization_id: organizationId, provider: "meta" }, include: WITH_ADS }));
  }

  /** Starts or stops a campaign created here, with its ad sets and ads. */
  async switchStatus(campaign: Campaign, status: AdStatus): Promise<Campaign> {
    const { token, remoteId } = await this.live(campaign);
    const sets = campaign.ad_sets.filter((s) => s.remote_id);
    if (status === "ACTIVE" && !sets.length) {
      throw new ApiError(422, "This campaign has no ad set on Meta, so there is nothing to launch — it was never completed (the reservation may have been refused). Delete it and create it again.");
    }
    // Meta only lets the ads of a reservation be paused.
    const parents = campaign.buying_type === "RESERVED" ? [] : [...sets.map((s) => s.remote_id!), remoteId];
    const ads = campaign.ad_sets.flatMap((s) => s.ads).flatMap((a) => a.remote_id ?? []);
    await remote(async () => {
      for (const id of [...ads, ...parents]) await this.network.setStatus(token, id, status);
    });
    await this.mark(campaign.id, status);
    return this.campaign(campaign.organization_id, campaign.id);
  }

  async insights(campaign: Campaign) {
    const { token, remoteId } = await this.live(campaign);
    return this.network.insights(token, remoteId).catch(() => ({}));
  }

  async remove(campaign: Campaign) {
    const card = campaign.remote_id ? await this.cardOf(campaign) : null;
    // The row goes away even when Meta no longer knows the campaign.
    if (card) await this.network.setStatus(this.token(card), campaign.remote_id!, "DELETED").catch(() => undefined);
    await this.forget(campaign.id);
    return { message: "Campaign deleted." };
  }

  async remoteCampaigns(organizationId: string, requested?: string | null) {
    const cards = await this.enabled(organizationId);
    const accountId = requested ?? selected(cards);
    if (!accountId) throw new ApiError(422, "No ad account selected.");
    return { ad_account_id: accountId, campaigns: await this.firstThatWorks(cards, (token) => this.network.campaigns(token, accountId)) };
  }

  async setRemoteStatus(organizationId: string, campaignId: string, status: AdStatus) {
    const cards = await this.enabled(organizationId);
    const local = await this.byRemoteId(organizationId, campaignId);
    // Its ad sets were created paused, so the campaign alone would never deliver.
    if (local?.ad_sets.some((s) => s.remote_id)) await this.switchStatus(local, status);
    else await this.firstThatWorks(cards, (token) => this.network.setStatus(token, campaignId, status));
    return { id: campaignId, status };
  }

  async remoteInsights(organizationId: string, campaignId: string) {
    return this.firstThatWorks(await this.enabled(organizationId), (token) => this.network.insights(token, campaignId));
  }

  async removeRemote(organizationId: string, campaignId: string) {
    await this.firstThatWorks(await this.enabled(organizationId), (token) => this.network.setStatus(token, campaignId, "DELETED"));
    const local = await this.byRemoteId(organizationId, campaignId);
    if (local) await this.forget(local.id);
    return { id: campaignId, status: "DELETED" };
  }

  async pages(organizationId: string) {
    const cards = await this.enabled(organizationId);
    const lists = await remote(() => Promise.all(cards.map((c) => this.network.pages(this.token(c)))));
    return [...new Map(lists.flat().reverse().map((p) => [p.id, p])).values()].reverse();
  }

  async context(organizationId: string): Promise<Record<string, unknown>> {
    const cards = await this.cards(organizationId);
    const accountId = selected(cards);
    return { account_currency: (accountId && (await this.account(cards, accountId))?.currency) || undefined };
  }

  /** Connected logins, enabled ones first. */
  private async cards(organizationId: string): Promise<integrations[]> {
    const cards = await this.db.integrations.findMany({
      where: { organization_id: organizationId, identifier: { in: LOGINS }, access_token: { not: null } }, orderBy: { created_at: "asc" },
    });
    const rank = (c: integrations) => (c.disabled ? 100 : 0) + LOGINS.indexOf(c.identifier);
    return cards.sort((a, b) => rank(a) - rank(b));
  }

  private async connected(organizationId: string): Promise<integrations[]> {
    const cards = await this.cards(organizationId);
    if (!cards.length) throw new ApiError(422, CONNECT_FIRST);
    return cards;
  }

  private async enabled(organizationId: string): Promise<integrations[]> {
    const cards = (await this.cards(organizationId)).filter((c) => !c.disabled);
    if (!cards.length) throw new ApiError(422, CONNECT_FIRST);
    return cards;
  }

  private token(card: integrations): string {
    return this.store.open(card).access_token!;
  }

  /** The accounts of every login; one that several can reach belongs to the first. */
  private async accounts(cards: integrations[], refresh = false): Promise<AccountsView[]> {
    // Any change to a login gives a new key, so a fresh connection shows at once.
    const key = `meta-ads-accounts:${sha256(cards.map((c) => `${c.id}:${c.updated_at?.getTime()}`).join())}`;
    if (refresh) await this.cache.forget(key);
    return this.cache.remember(key, ACCOUNTS_SECONDS, async () => {
      const lists = await Promise.all(cards.map(async (card) => {
        const accounts = await (async () => this.network.adAccounts(this.token(card)))().catch(() => []);
        return accounts.map((a) => viewOf(a, card));
      }));
      const merged = new Map<string, AccountsView>();
      for (const a of lists.flat()) if (!merged.has(a.id)) merged.set(a.id, a);
      return [...merged.values()];
    });
  }

  private async account(cards: integrations[], accountId: string): Promise<AccountsView | undefined> {
    const bare = accountId.replace(/^act_/, "");
    return (await this.accounts(cards)).find((a) => a.id === accountId || a.account_id === bare);
  }

  private async usable(organizationId: string, accountId: string, whenDisabled: string) {
    const cards = await this.connected(organizationId);
    const account = await this.account(cards, accountId);
    const card = cards.find((c) => c.id === account?.integration_id);
    if (!card) throw new ApiError(422, "That ad account is not available on any connected Meta login.");
    if (card.disabled) throw new ApiError(422, whenDisabled);
    return { card, token: this.token(card) };
  }

  private async firstThatWorks<T>(cards: integrations[], work: (token: string) => Promise<T>): Promise<T> {
    let last = CONNECT_FIRST;
    for (const card of cards) {
      try {
        return await work(this.token(card));
      } catch (e) {
        last = (e as Error).message;
      }
    }
    throw new ApiError(422, last);
  }

  private byRemoteId(organizationId: string, remoteId: string): Promise<Campaign | null> {
    return this.db.ad_campaigns.findFirst({ where: { organization_id: organizationId, provider: "meta", remote_id: remoteId }, include: WITH_ADS });
  }

  /** The login that created the campaign, or the ads login when that one is gone. */
  private async cardOf(campaign: Pick<Campaign, "organization_id" | "integration_id">): Promise<integrations | null> {
    const cards = await this.cards(campaign.organization_id);
    return cards.find((c) => c.id === campaign.integration_id) ?? cards.find((c) => c.identifier === "meta_ads") ?? null;
  }

  private async live(campaign: Campaign): Promise<{ token: string; remoteId: string }> {
    const card = await this.cardOf(campaign);
    if (!card || !campaign.remote_id) throw new ApiError(422, "Campaign is not live on Meta yet.");
    return { token: this.token(card), remoteId: campaign.remote_id };
  }

  private async mark(id: string, status: AdStatus): Promise<void> {
    await this.db.$transaction([
      this.db.ads.updateMany({ where: { ad_set: { ad_campaign_id: id }, remote_id: { not: null } }, data: { status } }),
      this.db.ad_sets.updateMany({ where: { ad_campaign_id: id, remote_id: { not: null } }, data: { status } }),
      this.db.ad_campaigns.update({ where: { id }, data: { status, error: null } }),
    ]);
  }

  /** Takes a campaign with all its parts out of our own lists. */
  async forget(id: string): Promise<void> {
    const data = { deleted_at: new Date() };
    await this.db.$transaction([
      this.db.ads.updateMany({ where: { ad_set: { ad_campaign_id: id } }, data }),
      this.db.ad_sets.updateMany({ where: { ad_campaign_id: id }, data }),
      this.db.ad_campaigns.update({ where: { id }, data }),
    ]);
  }
}

/** The chosen account is kept on the preferred login. */
const selected = (cards: integrations[]): string | null => (cards[0] && settingsOf(cards[0]).selected_ad_account_id) ?? null;
