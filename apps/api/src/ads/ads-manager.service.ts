import { Injectable, Logger } from "@nestjs/common";
import type { integrations, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { abortIf, ApiError } from "../common/http";
import { Cache } from "../common/redis";
import { ConnectService } from "../integrations/connect.service";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Connection } from "../integrations/provider";
import { AccountsView, viewOf } from "./accounts-view";
import { accountsCacheKey, AdAccount, AdsNetwork, AdStatus, pickAccount, Progress, settingsOf } from "./ads-network";

const ACCOUNTS_SECONDS = 300;

/** Failures of the network are the user's to read, not server errors. */
export async function remote<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw e instanceof ApiError ? e : new ApiError(422, (e as Error).message);
  }
}

/** What every ads manager screen does the same way, whichever the network. */
@Injectable()
export class AdsManagerService {
  private readonly log = new Logger("ads");

  constructor(
    private readonly db: Db,
    private readonly cache: Cache,
    private readonly store: IntegrationsService,
    private readonly connect: ConnectService,
  ) {}

  async status(network: AdsNetwork, organizationId: string, refresh: boolean) {
    const card = await this.card(network, organizationId);
    if (!card) return { connected: false };
    const accounts = await this.accounts(network, card, refresh);
    const settings = settingsOf((await this.card(network, organizationId)) ?? card);
    return {
      connected: true,
      has_ads_connection: true,
      connections: [{ id: card.id, name: card.name, type: card.identifier }],
      ad_accounts: accounts,
      selected_account: settings.selected_ad_account_id ?? null,
      ads_api_error: settings.ads_api_error ?? null,
    };
  }

  async select(network: AdsNetwork, organizationId: string, accountId: string) {
    const { card } = await this.usable(network, organizationId, accountId, "That ad account belongs to a disabled connection. Re-enable it on the Integrations page first.");
    await this.saveSettings(card, { selected_ad_account_id: accountId });
    return { selected_account: accountId };
  }

  async disconnect(network: AdsNetwork, organizationId: string) {
    const card = await this.card(network, organizationId);
    if (card) {
      await this.connect.remove(card);
      await this.cache.forget(accountsCacheKey(card.id));
    }
    return { message: `${network.name} disconnected.` };
  }

  async campaigns(network: AdsNetwork, organizationId: string, requested?: string | null) {
    const { connection, accountId } = await this.open(network, organizationId, requested);
    return { ad_account_id: accountId, campaigns: await remote(() => network.campaigns(connection, accountId)) };
  }

  async setStatus(network: AdsNetwork, organizationId: string, campaignId: string, status: AdStatus, requested?: string | null) {
    const { connection, accountId } = await this.open(network, organizationId, requested);
    const mine = { organization_id: organizationId, provider: network.campaignProvider, remote_id: campaignId };
    const paused = status === "ACTIVE"
      ? await this.db.ad_sets.findMany({ where: { campaign: { ...mine, deleted_at: null }, remote_id: { not: null }, status: { not: "ACTIVE" } } })
      : [];
    await remote(() => network.setStatus(connection, accountId, campaignId, status, paused.map((s) => s.remote_id!)));
    if (paused.length) {
      const ids = paused.map((s) => s.id);
      await this.db.ad_sets.updateMany({ where: { id: { in: ids } }, data: { status } });
      await this.db.ads.updateMany({ where: { ad_set_id: { in: ids } }, data: { status } });
    }
    await this.db.ad_campaigns.updateMany({ where: mine, data: { status } });
    return { id: campaignId, status };
  }

  async insights(network: AdsNetwork, organizationId: string, campaignId: string, requested?: string | null) {
    const { connection, accountId } = await this.open(network, organizationId, requested);
    return remote(() => network.insights(connection, accountId, campaignId));
  }

  async remove(network: AdsNetwork, organizationId: string, campaignId: string, requested?: string | null) {
    const { connection, accountId } = await this.open(network, organizationId, requested);
    const onlyPaused = await remote(() => network.remove(connection, accountId, campaignId));
    const where = { organization_id: organizationId, provider: network.campaignProvider, remote_id: campaignId, deleted_at: null };
    if (onlyPaused) {
      await this.db.ad_campaigns.updateMany({ where, data: { status: "PAUSED" } });
      return { status: "PAUSED", message: onlyPaused };
    }
    const deleted = { deleted_at: new Date() };
    await this.db.$transaction([
      this.db.ads.updateMany({ where: { ad_set: { campaign: where } }, data: deleted }),
      this.db.ad_sets.updateMany({ where: { campaign: where }, data: deleted }),
      this.db.ad_campaigns.updateMany({ where, data: deleted }),
    ]);
    return { message: "Campaign deleted." };
  }

  /** A connection with a working token and the ad account to use. */
  async open(network: AdsNetwork, organizationId: string, requested?: string | null): Promise<{ card: integrations; connection: Connection; accountId: string }> {
    const card = await this.connected(network, organizationId);
    const accountId = requested ?? settingsOf(card).selected_ad_account_id;
    if (!accountId) throw new ApiError(422, "No ad account selected.");
    return { card, accountId, connection: await remote(() => network.fresh(this.store.open(card))) };
  }

  /** Same, for creating: the account must be on this login and the connection enabled. */
  async openForCreate(network: AdsNetwork, organizationId: string, requested?: string | null) {
    const card = await this.connected(network, organizationId);
    const wanted = requested ?? settingsOf(card).selected_ad_account_id;
    if (!wanted) throw new ApiError(422, "No ad account selected.");
    const { account } = await this.usable(network, organizationId, wanted, "This ad account belongs to a disabled connection. Re-enable it on the Integrations page to create campaigns on it.");
    return { account, ...(await this.open(network, organizationId, wanted)) };
  }

  /** Currency and timezone of the chosen account, for the AI draft. */
  async context(network: AdsNetwork, organizationId: string): Promise<Record<string, unknown>> {
    const card = await this.card(network, organizationId);
    if (!card) return {};
    const chosen = settingsOf(card).selected_ad_account_id;
    const account = (await this.accounts(network, card)).find((a) => a.id === chosen);
    return { account_currency: account?.currency ?? undefined, account_timezone: account?.timezone ?? undefined, account_country: account?.country ?? undefined };
  }

  /**
   * Stores the campaign first, then creates it on the network. When a step fails the row stays with
   * the reason, because part of the campaign may already exist there.
   */
  async record(data: Prisma.ad_campaignsCreateInput, create: (saved: Progress) => Promise<void>) {
    const include = { ad_sets: { include: { ads: true } } };
    const row = await this.db.ad_campaigns.create({ data, include });
    const reload = () => this.db.ad_campaigns.findUniqueOrThrow({ where: { id: row.id }, include });
    const adSet = row.ad_sets[0];
    try {
      await create({
        campaign: (remote_id) => this.db.ad_campaigns.update({ where: { id: row.id }, data: { remote_id } }),
        adSet: (remote_id) => this.db.ad_sets.update({ where: { id: adSet.id }, data: { remote_id } }),
        ad: (remote_id, remote_creative_id) => this.db.ads.update({ where: { id: adSet.ads[0].id }, data: { remote_id, remote_creative_id } }),
        reservation: (rf_prediction_id) => this.db.ad_sets.update({ where: { id: adSet.id }, data: { rf_prediction_id } }),
      });
    } catch (e) {
      const message = (e as Error).message;
      this.log.warn(`${data.provider} campaign failed: ${message}`);
      await this.db.ad_campaigns.update({ where: { id: row.id }, data: { error: message } });
      throw new ApiError(422, message, { campaign: await reload() });
    }
    return reload();
  }

  private async usable(network: AdsNetwork, organizationId: string, accountId: string, whenDisabled: string) {
    const card = await this.connected(network, organizationId);
    const account = (await this.accounts(network, card)).find((a) => a.id === accountId || a.account_id === accountId);
    abortIf(!account, 422, `That ad account is not available on the connected ${network.name} login.`);
    abortIf(card.disabled, 422, whenDisabled);
    return { card, account: account! };
  }

  private async connected(network: AdsNetwork, organizationId: string): Promise<integrations> {
    const card = await this.card(network, organizationId);
    if (!card) throw new ApiError(422, `Connect ${network.name} first.`);
    return card;
  }

  private card(network: AdsNetwork, organizationId: string): Promise<integrations | null> {
    return this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: network.identifier }, orderBy: { created_at: "asc" } });
  }

  private async accounts(network: AdsNetwork, card: integrations, refresh = false): Promise<AccountsView[]> {
    const key = accountsCacheKey(card.id);
    if (refresh) await this.cache.forget(key);
    const accounts = await this.cache.remember(key, ACCOUNTS_SECONDS, () => this.sync(network, card));
    return accounts.map((a) => viewOf(a, card));
  }

  /** Reads the accounts again; when the network refuses, the stored ones stay and the reason is shown. */
  private async sync(network: AdsNetwork, card: integrations): Promise<AdAccount[]> {
    const settings = settingsOf(card);
    try {
      const connection = await network.fresh(this.store.open(card));
      const accounts = await network.fetchAdAccounts(connection);
      await this.saveSettings(card, { ad_accounts: accounts, selected_ad_account_id: pickAccount(accounts, settings.selected_ad_account_id), ads_api_error: null });
      return accounts;
    } catch (e) {
      await this.saveSettings(card, { ads_api_error: (e as Error).message });
      return settings.ad_accounts ?? [];
    }
  }

  private async saveSettings(card: integrations, changes: object): Promise<void> {
    const settings = { ...settingsOf(card), ...changes } as unknown as Prisma.InputJsonObject;
    await this.db.integrations.update({ where: { id: card.id }, data: { additional_settings: settings } });
  }
}
