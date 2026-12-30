import { Injectable } from "@nestjs/common";
import type { integrations } from "@prisma/client";
import { Db } from "../../common/db";
import { publicIntegration } from "../../integrations/integrations.service";
import { CARDS, platformOf, PUBLISHABLE } from "./platforms";

/** Where this workspace can really publish. Nothing is written for a channel that is not here. */
@Injectable()
export class Channels {
  constructor(private readonly db: Db) {}

  /** The accounts that work now, the oldest first. */
  async cards(organizationId: string): Promise<integrations[]> {
    const rows = await this.db.integrations.findMany({ where: { organization_id: organizationId, disabled: false, identifier: { in: PUBLISHABLE.map((p) => CARDS[p]) } }, orderBy: [{ created_at: "asc" }, { id: "asc" }] });
    return rows.filter((r) => !r.token_expiration || r.token_expiration > new Date() || r.refresh_token);
  }

  async list(organizationId: string): Promise<string[]> {
    const here = new Set((await this.cards(organizationId)).map((c) => platformOf(c.identifier)));
    return PUBLISHABLE.filter((p) => here.has(p));
  }

  async has(organizationId: string, platform: string): Promise<boolean> {
    return (await this.list(organizationId)).includes(platform.toLowerCase());
  }

  /** The ones asked for that are connected; asking for none, or for none that is connected, means all of them. Never more than those. */
  async intersect(organizationId: string, wanted: readonly string[]): Promise<string[]> {
    const here = await this.list(organizationId);
    const asked = [...new Set(wanted.map((p) => p.toLowerCase()))].filter((p) => here.includes(p));
    return asked.length ? asked : here;
  }

  /** The account a post for this channel goes out from: the one it already has if it fits, else the first. */
  async cardFor(organizationId: string, platform: string, current?: string | null): Promise<string | null> {
    const fit = (await this.cards(organizationId)).filter((c) => platformOf(c.identifier) === platform);
    return (fit.find((c) => c.id === current) ?? fit[0])?.id ?? null;
  }

  async shown(organizationId: string) {
    return (await this.cards(organizationId)).map((c) => ({ ...publicIntegration(c), platform: platformOf(c.identifier) }));
  }
}
