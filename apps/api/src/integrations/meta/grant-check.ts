import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { sha256 } from "../../common/crypto";
import { Db } from "../../common/db";
import { IntegrationsService } from "../integrations.service";
import type { Connection } from "../provider";
import { appToken, env, facebookGraph, get, getAll, Json } from "./graph";

type Kind = "page" | "instagram";
/** Permissions each card needs, by the asset they must cover. */
const NEEDS: Record<string, Partial<Record<Kind, string[]>>> = {
  facebook: { page: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"] },
  facebook_page_insights: { page: ["pages_show_list", "pages_read_engagement"] },
  messenger: { page: ["pages_show_list", "pages_messaging", "pages_manage_metadata"] },
  instagram: { instagram: ["instagram_basic", "instagram_content_publish"], page: ["pages_show_list", "pages_read_engagement"] },
  instagram_page_insights: { instagram: ["instagram_basic", "instagram_manage_insights"], page: ["pages_show_list", "pages_read_engagement"] },
  instagram_dm: { instagram: ["instagram_basic", "instagram_manage_messages"], page: ["pages_show_list", "pages_manage_metadata"] },
};
export const META_CARDS = Object.keys(NEEDS);

interface Plan {
  card: Connection;
  token: string;
  app: string;
  page: string | null;
  instagram: string | null;
}
interface Grant {
  data: Json;
  /** What a system user really reaches; its permissions always claim "everything". Null when Meta did not say. */
  pages: string[] | null;
  instagram: string[] | null;
}

/** Meta keeps one grant per app and person, so a later login can silently cut off older cards. */
@Injectable()
export class MetaGrantCheck {
  private readonly log = new Logger("meta-grants");

  constructor(private readonly db: Db, private readonly store: IntegrationsService) {}

  /** Marks the cards that lost access, and answers them. Never marks a card because Meta did not reply. */
  async run(organizationId: string): Promise<Connection[]> {
    const rows = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: META_CARDS } } });
    const grants = new Map<string, Promise<Grant | null>>();
    const broken: Connection[] = [];
    for (const row of rows) {
      const plan = this.plan(this.store.open(row));
      if (!plan) continue;
      const key = sha256(`${plan.app}|${plan.token}`);
      if (!grants.has(key)) grants.set(key, this.grant(plan).catch(() => null));
      const grant = await grants.get(key)!;
      if (!grant) continue;
      const missing = missingKinds(plan, grant);
      await this.flag(plan.card, missing, grant.data.user_id);
      if (missing.length) broken.push(plan.card);
    }
    return broken;
  }

  async runAll(): Promise<void> {
    const orgs = await this.db.integrations.findMany({ where: { identifier: { in: META_CARDS } }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of orgs) await this.run(organization_id).catch((e: Error) => this.log.warn(`${organization_id}: ${e.message}`));
  }

  private plan(card: Connection): Plan | null {
    const settings = (card.additional_settings ?? {}) as Json;
    const isInstagram = card.identifier.startsWith("instagram");
    if (isInstagram && settings.login !== "facebook") return null;
    const isPage = card.identifier.startsWith("facebook");
    const token = isPage ? card.access_token : settings.user_token;
    const app = appFor(card.identifier);
    if (!token || !app) return null;
    const page = isPage ? settings.selected_page_id : card.identifier === "messenger" ? card.provider_identifier : settings.page_id;
    return { card, token, app, page: page ? String(page) : null, instagram: isInstagram ? card.provider_identifier : null };
  }

  private async grant({ token, app }: Plan): Promise<Grant | null> {
    const base = facebookGraph();
    const res = await get(`${base}/debug_token`, { input_token: token, access_token: app });
    if (!res.ok || !res.json.data) return null;
    const grant: Grant = { data: res.json.data, pages: null, instagram: null };
    if (grant.data.type !== "SYSTEM_USER") return grant;
    const ids = async (edge: string): Promise<string[] | null> => {
      const first = await get(`${base}/me/${edge}`, { fields: "id", limit: 1, access_token: token });
      return first.ok ? (await getAll(`${base}/me/${edge}`, { fields: "id", limit: 200, access_token: token })).map((a) => String(a.id)) : null;
    };
    const [instagram, accounts, assigned] = await Promise.all([ids("assigned_instagram_accounts"), ids("accounts"), ids("assigned_pages")]);
    grant.instagram = instagram;
    if (accounts || assigned) grant.pages = [...(accounts ?? []), ...(assigned ?? [])];
    return grant;
  }

  private async flag(card: Connection, missing: string[], person: unknown): Promise<void> {
    const { meta_access_lost: lost, ...settings } = (card.additional_settings ?? {}) as Prisma.JsonObject;
    const had = (lost as { missing?: string[] } | undefined)?.missing ?? [];
    // Meta names only the person when it asks us to delete what they connected.
    const known = !person || settings.meta_user_id === String(person);
    if (known && had.join() === missing.join()) return;
    if (!known) settings.meta_user_id = String(person);
    const next = missing.length ? { ...settings, meta_access_lost: { missing, at: new Date().toISOString() } } : settings;
    await this.store.save(card.id, { additional_settings: next as Prisma.InputJsonObject });
  }
}

function missingKinds(plan: Plan, { data, pages, instagram }: Grant): string[] {
  if (!data.is_valid) return ["token"];
  const missing: string[] = [];
  if (instagram && plan.instagram && !instagram.includes(plan.instagram)) missing.push("instagram");
  if (pages && plan.page && !pages.includes(plan.page)) missing.push("page");
  const scopes = (data.scopes ?? []) as string[];
  // Without target_ids a permission covers every account.
  const targets = new Map(((data.granular_scopes ?? []) as Json[]).map((s) => [s.scope as string, s.target_ids?.map(String) as string[] | undefined]));
  for (const [kind, permissions] of Object.entries(NEEDS[plan.card.identifier] ?? {}) as [Kind, string[]][]) {
    const target = plan[kind];
    if (!target || missing.includes(kind)) continue;
    if (permissions.some((p) => !scopes.includes(p) || targets.get(p)?.includes(target) === false)) missing.push(kind);
  }
  return missing;
}

function appFor(identifier: string): string | null {
  const own = identifier.toUpperCase();
  const family = identifier.startsWith("instagram") ? "INSTAGRAM" : "FACEBOOK";
  const id = env(`${own}_APP_ID`, `${family}_APP_ID`, "FACEBOOK_APP_ID");
  const secret = env(`${own}_APP_SECRET`, `${family}_APP_SECRET`, "FACEBOOK_APP_SECRET");
  return id && secret ? appToken({ id, secret }) : null;
}
