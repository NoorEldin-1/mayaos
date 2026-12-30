import { Injectable, type OnModuleInit } from "@nestjs/common";
import type { legal_kb_sources } from "@prisma/client";
import { z } from "zod";
import { Db } from "../../common/db";
import { pick } from "../../common/http";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { RecordsService } from "../records.service";
import { resource } from "../resources";
import { type Actor, hasRole, isoDay, parseDay, settingsOf } from "../support";
import { LegalAdvisor } from "./advisor.service";
import { KINDS, PAPER_KINDS, type PaperKind } from "./config";
import { about, LegalLibrary, piece, QUESTION_STATUSES, STATUSES, wholeInput } from "./library.service";
import { LegalPapers, type Review } from "./papers.service";
import { LegalRetriever } from "./retriever.service";
import { LegalSettings, settingsInput } from "./settings.service";

const id = z.string().min(1).max(64);
const language = z.enum(["ar", "en"]).nullish();
const kind = z.enum(PAPER_KINDS).nullish().catch("other");
const maybe = (max: number) => z.string().max(max).nullish();
const day = z.string().refine((v) => parseDay(v), "The date is not valid.").nullish();
const person = (ctx: ActionContext): Actor => {
  if (!ctx.me) throw refuse("permission_denied", "Insufficient permissions.");
  return ctx.me;
};
const languageOf = (said: "ar" | "en" | null | undefined, text: string): "ar" | "en" => said ?? (/\p{Script=Arabic}/u.test(text) ? "ar" : "en");

/** The adviser and the contracts for everybody, and the library for the platform admin alone. */
@Injectable()
export class LegalActions implements OnModuleInit {
  constructor(
    private readonly registry: ActionRegistry, private readonly db: Db, private readonly records: RecordsService, private readonly advisor: LegalAdvisor, private readonly papers: LegalPapers, private readonly library: LegalLibrary, private readonly settings: LegalSettings, private readonly retriever: LegalRetriever,
  ) {}

  onModuleInit(): void {
    this.registry.register([...this.forWorkspaces(), ...this.forPlatform()]);
  }

  private forWorkspaces() {
    const team = { engine: "Legal", module: "legal", via: ["http", "agent", "api"], risk: "safe", role: "USER" } as const;
    return [
      defineAction({
        // What was asked is between the person and the adviser, so the log of the workspace says nothing about it.
        ...team, name: "chat", logged: true, input: z.object({ message: z.string().min(3).max(4000), conversation_id: id.nullish() }),
        run: (ctx, input) => this.advisor.chat(person(ctx), input),
      }),
      defineAction({
        ...team, name: "review_document", logged: true, input: z.object({ document_text: maybe(200_000), document_id: id.nullish(), filename: maybe(255) }),
        run: async (ctx, input) => {
          const me = person(ctx);
          if (!input.document_id) return this.advisor.review(me, { text: input.document_text ?? "", filename: input.filename });
          if (!hasRole(me.role, "ADMIN")) throw refuse("permission_denied", "Insufficient permissions.");
          const document = await this.records.own(resource("documents"), input.document_id, me);
          return this.advisor.review(me, { text: document.content, filename: document.title, documentId: document.id });
        },
      }),
      defineAction({
        ...team, name: "list_conversations", reads: true, input: z.object({}),
        run: async (ctx) => {
          const conversations = await this.advisor.conversations(person(ctx));
          return { status: "ok", conversations, count: conversations.length };
        },
      }),
      defineAction({ ...team, name: "get_conversation", reads: true, input: z.object({ conversation_id: id }), run: (ctx, input) => this.advisor.conversation(person(ctx), input.conversation_id) }),
      defineAction({
        ...team, name: "get_taxonomy", reads: true, input: z.object({}),
        run: async (ctx) => {
          const { countries, topics } = await this.library.terms(true);
          const { country } = await settingsOf(this.db, ctx.organizationId);
          const own = await this.retriever.country(country);
          const org = await this.db.organizations.findUniqueOrThrow({ where: { id: ctx.organizationId } });
          const articles = own ? await this.db.legal_kb_chunks.count({ where: { country: own.code, active: true } }) : 0;
          return {
            status: "ok", countries: countries.map((c) => ({ ...pick(c, ["code", "name_en", "name_ar"]), flag: (c.details as { flag?: string } | null)?.flag ?? null })), topics: topics.map((t) => pick(t, ["code", "name_en", "name_ar"])),
            // Which laws this workspace is answered from, if any.
            country: { written: country, ...(own ? pick(own, ["code", "name_en", "name_ar"]) : { code: null }), articles }, use: await this.advisor.use(org),
          };
        },
      }),
      defineAction({
        ...team, name: "create_document", role: "ADMIN", input: z.object({ title: z.string().min(1).max(200), type: kind, document_type: kind, counterparty: maybe(200), terms: maybe(5000), language }),
        run: async (ctx, input) => {
          const me = person(ctx);
          const what: PaperKind = input.document_type ?? input.type ?? "other";
          const said = { title: input.title, kind: what, party: input.counterparty, language: languageOf(input.language, `${input.title} ${input.terms ?? ""}`) };
          const row = await (input.terms ? this.papers.draft(me, { ...said, terms: input.terms }) : this.papers.blank(me, said));
          const made = (row as { id: string }).id;
          return { status: "ok", id: made, document_id: made, title: input.title, document_type: what };
        },
      }),
      defineAction({
        ...team, name: "analyze_contract", role: "ADMIN", input: z.object({ contract_text: maybe(200_000), content: maybe(200_000), title: maybe(200), document_type: kind, counterparty: maybe(200), expires_at: day, language }),
        run: async (ctx, input) => {
          const text = (input.contract_text ?? input.content ?? "").trim();
          if (!text) throw refuse("MISSING_CONTRACT_TEXT", "Paste the text of the contract.");
          const { id: document, title, review } = await this.papers.analyze(person(ctx), { title: input.title || "Untitled document", text, kind: input.document_type ?? "contract", party: input.counterparty, ends_on: input.expires_at, language: languageOf(input.language, text) });
          return {
            status: "ok", id: document, document_id: document, title, document_type: input.document_type ?? "contract", risk_level: review?.risk_level ?? null, risk_score: review?.risk_score ?? 0, summary: review?.summary ?? null,
            clauses: (review?.risks ?? []).map((r) => ({ category: r.category, severity: r.level, excerpt: r.clause, note: r.problem })), flags: review?.flags ?? [], recommendations: review?.recommendations ?? [], ai_failure: review === null,
          };
        },
      }),
      defineAction({
        ...team, name: "list_documents", role: "ADMIN", reads: true, input: z.object({ status: z.enum(["draft", "active", "ended"]).nullish().catch(null) }),
        run: async (ctx, input) => {
          const rows = await this.db.legal_documents.findMany({ where: { organization_id: ctx.organizationId, ...(input.status ? { status: input.status } : {}) }, orderBy: { created_at: "desc" }, take: 100 });
          const documents = rows.map((d) => {
            const review = d.review as Partial<Review> | null;
            return { document_id: d.id, title: d.title, counterparty: d.party, document_type: d.kind, status: d.status, risk_level: review?.risk_level ?? null, risk_score: review?.risk_score ?? null, expires_at: d.ends_on && isoDay(d.ends_on), signed: d.signed_at !== null };
          });
          return { status: "ok", documents, count: documents.length };
        },
      }),
    ];
  }

  /** No way in from a workspace: only the rooms of the platform admin call these. */
  private forPlatform() {
    const room = { engine: "Legal", module: "legal", via: [], risk: "safe", role: "USER", logged: true } as const;
    const source = z.object({ source_id: id });
    const shown = (s: legal_kb_sources) => ({ status: "ok", ...sourceRow(s) });
    return [
      defineAction({
        ...room, name: "import_processed", input: about.extend({ document: wholeInput.nullish(), chunks: z.array(piece).max(3000).nullish(), embedding_model: maybe(100) }),
        run: async (ctx, { document, chunks, embedding_model, ...rest }) => shown(await this.library.importPieces(ctx.me, rest, document ?? {}, chunks ?? [], embedding_model ?? null)),
      }),
      defineAction({
        ...room, name: "list_sources", reads: true, input: z.object({ country_code: maybe(60), status: z.enum(STATUSES).nullish() }),
        run: async (_ctx, input) => {
          const sources = (await this.library.sources({ ...(input.country_code ? { country: { equals: input.country_code, mode: "insensitive" } } : {}), ...(input.status ? { status: input.status } : {}) })).map(sourceRow);
          return { status: "ok", sources, count: sources.length };
        },
      }),
      defineAction({ ...room, name: "source_status", reads: true, input: source, run: async (_ctx, input) => shown(await this.library.source(input.source_id)) }),
      defineAction({ ...room, name: "activate_source", input: source, run: async (_ctx, input) => shown(await this.library.activate(input.source_id, true)) }),
      defineAction({ ...room, name: "deactivate_source", input: source, run: async (_ctx, input) => shown(await this.library.activate(input.source_id, false)) }),
      defineAction({ ...room, name: "reprocess_source", input: source, run: async (_ctx, input) => shown(await this.library.reprocess(input.source_id)) }),
      defineAction({
        ...room, name: "delete_source", input: source,
        run: async (_ctx, input) => {
          await this.library.remove(input.source_id);
          return { status: "ok", deleted: true };
        },
      }),
      defineAction({
        ...room, name: "search_online", reads: true, input: z.object({ query: z.string().min(3).max(500) }),
        run: async (ctx, { query }) => ({ status: "ok", query, results: await this.library.suggest(ctx.me, query), unverified: true, note: "These are ideas of the AI, which did not open the internet. Check each address before you add it." }),
      }),
      defineAction({
        ...room, name: "fetch_source", input: about.extend({ url: z.string().min(1).max(2048) }),
        run: async (ctx, { url, ...rest }) => ({ ...shown(await this.library.fetch(ctx.me, url, rest)), requires_admin_review: true }),
      }),
      defineAction({ ...room, name: "taxonomy_list", reads: true, input: z.object({}), run: async () => ({ status: "ok", ...(await this.library.terms()) }) }),
      defineAction({
        ...room, name: "taxonomy_upsert",
        input: z.object({ kind: z.enum(KINDS), data: z.object({ code: z.string().regex(/^[\w-]{1,60}$/, "Use letters, numbers and dashes only."), name_en: maybe(200), name_ar: maybe(200), active: z.boolean().nullish(), details: z.object({
          flag: maybe(10), primary_language: language, secondary_language: language, legal_system: maybe(60), weight: z.coerce.number().min(0).max(1).optional(), parent: maybe(60), keywords_ar: z.array(z.string().max(100)).max(50).optional(), keywords_en: z.array(z.string().max(100)).max(50).optional(), country: maybe(60), type: maybe(60),
        }).nullish() }) }),
        run: async (_ctx, { kind: list, data }) => ({ status: "ok", code: (await this.library.saveTerm(list, data)).code }),
      }),
      defineAction({
        ...room, name: "taxonomy_delete", input: z.object({ kind: z.enum(KINDS), code: z.string().min(1).max(60) }),
        run: async (_ctx, input) => {
          await this.library.removeTerm(input.kind, input.code);
          return { status: "ok", deleted: true };
        },
      }),
      defineAction({
        ...room, name: "unanswered_list", reads: true, input: z.object({ status: z.enum(QUESTION_STATUSES).nullish() }),
        run: async (_ctx, input) => {
          const entries = (await this.library.questions(input.status ?? "unresolved")).map(({ askers, hash: _hash, ...q }) => ({ ...q, workspaces: askers.length }));
          return { status: "ok", entries, count: entries.length };
        },
      }),
      defineAction({
        ...room, name: "unanswered_update", input: z.object({ id, status: z.enum(QUESTION_STATUSES).nullish(), resolution_notes: maybe(2000) }),
        run: async (_ctx, input) => {
          const row = await this.library.settle(input.id, input.status, input.resolution_notes);
          return { status: "ok", id: row.id, new_status: row.status };
        },
      }),
      defineAction({ ...room, name: "settings_get", reads: true, input: z.object({}), run: async () => ({ status: "ok", settings: await this.settings.stored(), defaults: this.settings.defaults() }) }),
      defineAction({ ...room, name: "settings_update", input: z.object({ settings: settingsInput }), run: async (_ctx, input) => ({ status: "ok", updated: await this.settings.save(input.settings) }) }),
    ];
  }
}

export const sourceRow = (s: legal_kb_sources) => ({
  source_id: s.id, ...pick(s, ["title", "original_name", "country", "document_type", "authority", "scope", "industries", "topics", "language", "source_url", "notes", "ai_summary", "ai_tags", "chunk_count", "active", "usage_count", "created_at", "processed_at"]),
  effective_date: s.effective_date && isoDay(s.effective_date), processing_status: s.status, processing_error: s.error,
});
export const ROOM_ACTIONS = [
  "import_processed", "list_sources", "source_status", "activate_source", "deactivate_source", "reprocess_source", "delete_source", "search_online", "fetch_source", "taxonomy_list", "taxonomy_upsert", "taxonomy_delete", "unanswered_list", "unanswered_update", "settings_get", "settings_update",
] as const;
