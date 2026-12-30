import { Injectable } from "@nestjs/common";
import type { conversations, integrations } from "@prisma/client";
import { Db } from "../common/db";
import { cut } from "../common/http";
import { IntegrationsService } from "../integrations/integrations.service";
import type { Json } from "../integrations/meta/graph";
import { Registry } from "../integrations/registry";
import { type ContactProfile, isMessaging } from "./messaging";
import { fold } from "./threads";

const NOBODY: ContactProfile = { name: null, avatar: null, username: null };

/**
 * Repairs what older versions of the inbox left behind: customers without a name, and one person of Instagram in two
 * conversations, one for their comments and one for their messages. Run twice, it finds nothing the second time.
 */
@Injectable()
export class InboxRepair {
  constructor(private readonly db: Db, private readonly registry: Registry, private readonly store: IntegrationsService) {}

  async run(organizationId: string, dryRun: boolean) {
    const cards = await this.db.integrations.findMany({ where: { organization_id: organizationId, identifier: { in: ["messenger", "instagram_dm"] }, disabled: false } });
    const rows = await this.db.conversations.findMany({ where: { organization_id: organizationId, integration_id: { in: cards.map((c) => c.id) }, merged_into_id: null }, orderBy: { created_at: "asc" } });
    const totals = { checked: 0, resolved: 0, unresolved: 0, stamped: 0, usernames: 0, merged: 0, skipped: 0 };
    for (const card of cards) {
      const asked = new Map<string, Promise<ContactProfile>>();
      const profile = (id: string) => asked.get(id) ?? asked.set(id, this.profile(card, id)).get(id)!;
      const now: conversations[] = [];
      for (const row of rows.filter((r) => r.integration_id === card.id)) {
        const change: Partial<conversations> = {};
        const instagram = row.channel === "instagram";
        if (instagram && !row.contact_id_source) {
          const source = await this.source(row.id);
          if (source) change.contact_id_source = source;
          if (source) totals.stamped++;
        }
        // The id of a comment opens no profile.
        const known = (change.contact_id_source ?? row.contact_id_source) === "comment" ? null : profile;
        if (!row.contact_name || row.contact_name === row.contact_id) {
          totals.checked++;
          const name = known && (await known(row.contact_id)).name;
          if (name) change.contact_name = cut(name, 200);
          totals[name ? "resolved" : "unresolved"]++;
        }
        if (instagram && !row.contact_username) {
          const username = known ? (await known(row.contact_id)).username : null;
          if (username) change.contact_username = username;
          if (username) totals.usernames++;
        }
        if (!dryRun && Object.keys(change).length) await this.db.conversations.update({ where: { id: row.id }, data: change as object });
        now.push({ ...row, ...change });
      }
      for (const username of new Set(now.map((r) => r.contact_username))) {
        const group = username ? now.filter((r) => r.contact_username === username) : [];
        if (group.length < 2) continue;
        const keep = group.find((c) => c.contact_id_source === "igsid");
        const folds = group.filter((c) => c.contact_id_source === "comment");
        // People change their names, so the network is asked who this is today before any history is moved.
        if (!keep || !folds.length || (await profile(keep.contact_id)).username !== username) {
          totals.skipped++;
          continue;
        }
        for (const from of folds) {
          if (!dryRun) await this.db.$transaction(async (tx) => fold(tx, await tx.conversations.findUniqueOrThrow({ where: { id: from.id } }), await tx.conversations.findUniqueOrThrow({ where: { id: keep.id } })));
          totals.merged++;
        }
      }
    }
    return { dry_run: dryRun, ...totals };
  }

  /** Anything they wrote that is not a comment shows that their id takes messages. */
  private async source(conversationId: string): Promise<"igsid" | "comment" | null> {
    const said = await this.db.messages.findMany({ where: { conversation_id: conversationId, direction: "in" }, orderBy: { created_at: "desc" }, take: 50, select: { meta: true } });
    if (!said.length) return null;
    return said.every((m) => (m.meta as Json | null)?.source === "comment") ? "comment" : "igsid";
  }

  private async profile(card: integrations, contactId: string): Promise<ContactProfile> {
    const provider = this.registry.has(card.identifier) ? this.registry.get(card.identifier) : null;
    if (!provider || !isMessaging(provider) || !provider.contactProfile) return NOBODY;
    return provider.contactProfile(this.store.open(card), contactId).catch(() => NOBODY);
  }
}
