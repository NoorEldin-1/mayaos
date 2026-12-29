import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import { z } from "zod";
import { MinRole } from "../auth/context";
import { randomString } from "../common/crypto";
import { Db } from "../common/db";
import { ApiError, invalid, parse } from "../common/http";
import { ContractsService } from "./contracts.service";
import { Events } from "./events";
import { RecordsService } from "./records.service";
import { resource } from "./resources";
import { Actor, addDays, isoDay, Me, parseDay, today } from "./support";

/** The life of a contract after it is written: earlier texts, signing, dates and renewal. */
@MinRole("ADMIN")
@Controller("api/legal")
export class ContractsController {
  constructor(private readonly db: Db, private readonly records: RecordsService, private readonly contracts: ContractsService, private readonly events: Events) {}

  @Get("documents/:id/more")
  async more(@Param("id") id: string, @Me() me: Actor) {
    await this.records.own(resource("documents"), id, me);
    const own = { organization_id: me.org.id, document_id: id };
    const [versions, obligations] = await Promise.all([
      this.db.legal_versions.findMany({ where: own, orderBy: { number: "desc" }, take: 50 }),
      this.db.legal_obligations.findMany({ where: own, orderBy: { due_on: "asc" }, take: 200 }),
    ]);
    const users = await this.db.users.findMany({ where: { id: { in: versions.flatMap((v) => v.user_id ?? []) }, deleted_at: undefined }, select: { id: true, name: true } });
    return { versions: versions.map((v) => ({ ...v, user_name: users.find((u) => u.id === v.user_id)?.name ?? null })), obligations };
  }

  /** From here the text is locked, so the other party signs exactly what they read. */
  @Post("documents/:id/send")
  @HttpCode(200)
  async send(@Param("id") id: string, @Me() me: Actor) {
    const document = await this.records.own(resource("documents"), id, me);
    if (/\[[^\]\n]{1,200}\]|\{\{[^}\n]{1,100}\}\}/.test(document.content)) throw new ApiError(422, "Fill in the parts between brackets first.");
    await this.db.legal_documents.updateMany({ where: { id, slug: null }, data: { slug: randomString(24), sent_at: new Date() } });
    await this.events.record(me.org.id, me.user.id, "document_sent", "documents", id, document.title);
    return this.records.get("documents", id, me);
  }

  @Post("documents/:id/withdraw")
  @HttpCode(200)
  async withdraw(@Param("id") id: string, @Me() me: Actor) {
    await this.records.own(resource("documents"), id, me);
    const { count } = await this.db.legal_documents.updateMany({ where: { id, signed_at: null }, data: { slug: null, sent_at: null, viewed_at: null } });
    if (!count) throw new ApiError(422, "This document is signed, so it stays as it is.");
    return this.records.get("documents", id, me);
  }

  /** A new draft with the same text for the time after this one. */
  @Post("documents/:id/renew")
  @HttpCode(200)
  async renew(@Param("id") id: string, @Body() body: unknown, @Me() me: Actor) {
    const { ends_on } = parse(z.object({ ends_on: z.string().refine((v) => parseDay(v), "The date is not valid.") }), body);
    const old = await this.records.own(resource("documents"), id, me);
    if (await this.db.legal_documents.count({ where: { organization_id: me.org.id, renews_id: id } })) throw new ApiError(422, "This document already has a renewal.");
    const starts = old.ends_on ? addDays(old.ends_on, 1) : today();
    if (parseDay(ends_on)! < starts) throw invalid({ ends_on: "The end date is before the start date." });
    return this.records.create("documents", { title: old.title, kind: old.kind, party: old.party, content: old.content, value: old.value === null ? null : Number(old.value), starts_on: isoDay(starts), ends_on }, me, { renews_id: id });
  }
}
