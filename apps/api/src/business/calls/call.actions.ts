import { Injectable, type OnModuleInit } from "@nestjs/common";
import type { calls, Prisma, voice_agent_configs } from "@prisma/client";
import { z } from "zod";
import { randomString, sha256 } from "../../common/crypto";
import { Db } from "../../common/db";
import { IntegrationsService } from "../../integrations/integrations.service";
import { settingsOfCard } from "../../messaging/drivers/driver";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { addDays, isoDay, momentIn, settingsOf, zonedDay } from "../support";
import { CallAnalysis } from "./analysis.service";
import { togglesOf } from "./phone.service";
import { ACTIVE, ENDED, type Turn } from "./voice";

const STATUSES = [...ACTIVE, ...ENDED];
const text = (max: number) => z.string().trim().transform((s) => s.slice(0, max)).nullish();
const moment = z.coerce.date().min(new Date("2000-01-01")).max(new Date("2100-01-01")).nullish().catch(null);
const pick = { call_id: z.string().max(64).nullish(), voice_call_id: z.string().max(64).nullish() };

/** Calls from the browser have no word of a telephone company. */
const statusOf = (c: calls): string => c.call_status ?? (c.status === "active" ? "in-progress" : "completed");
const row = (c: calls) => ({
  call_id: c.id, voice_call_id: c.id, caller_name: c.caller_name, caller_number: c.phone, direction: c.direction, language: c.language, status: statusOf(c), outcome: c.outcome, sentiment: c.sentiment,
  duration_seconds: c.duration_seconds ?? 0, turn_count: (c.transcript as unknown as Turn[]).length, agent: c.agent, started_at: c.started_at,
});
export const configRow = (c: voice_agent_configs) => ({ config_id: c.id, name: c.name, system_prompt: c.system_prompt, voice_id: c.voice_id, language: c.language, greeting: c.greeting, business_name: c.business_name, ai_model: c.ai_model, temperature: c.temperature, max_tokens: c.max_tokens, is_active: c.is_active, ...togglesOf(c) });

/** The call center, for a person, the agent or an automation. */
@Injectable()
export class CallActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly analysis: CallAnalysis, private readonly store: IntegrationsService) {}

  onModuleInit(): void {
    const all = { engine: "CallCenter", module: "call-center", via: ["http", "agent", "flow", "api"], risk: "safe", role: "USER" } as const;
    const look = { ...all, reads: true } as const;
    this.registry.register([
      defineAction({ ...look, name: "get_dashboard", input: z.object({}), run: (ctx) => this.dashboard(ctx.organizationId) }),
      defineAction({
        ...look, name: "list_calls",
        input: z.object({
          per_page: z.coerce.number().int().catch(25).transform((n) => Math.max(1, Math.min(100, n))), page: z.coerce.number().int().catch(1).transform((n) => Math.max(1, Math.min(100_000, n))),
          filter: z.enum(["all", "active", "completed"]).catch("all"), direction: z.enum(["inbound", "outbound"]).nullish().catch(null), search: text(200),
        }),
        run: async (ctx, { per_page, page, filter, direction, search }) => {
          const where: Prisma.callsWhereInput = {
            organization_id: ctx.organizationId, ...(filter === "all" ? {} : { status: filter === "active" ? "active" : "ended" }), ...(direction ? { direction } : {}),
            ...(search ? { OR: [{ caller_name: { contains: search, mode: "insensitive" } }, { phone: { contains: search } }] } : {}),
          };
          const [total, rows] = await Promise.all([this.db.calls.count({ where }), this.db.calls.findMany({ where, orderBy: [{ started_at: "desc" }, { id: "desc" }], skip: (page - 1) * per_page, take: per_page })]);
          return { status: "ok", calls: rows.map(row), total, page, per_page };
        },
      }),
      defineAction({
        ...look, name: "get_call", input: z.object(pick),
        run: async (ctx, input) => {
          const c = await this.one(ctx, input);
          return {
            status: "ok",
            call: { ...row(c), to_number: c.to_number, summary: c.summary, intent: c.intent, category: c.category, criticality: c.criticality, module_routing: c.module_routing, tags: c.tags ?? [], action_items: c.action_items ?? [], ai_model: c.ai_model, recording: Boolean(c.recording_url) },
            transcript: (c.transcript as unknown as Turn[]).map((t, i) => ({ turn_index: i, speaker: t.from, content: t.text })),
          };
        },
      }),
      defineAction({
        ...look, name: "get_agent_config", input: z.object({}),
        run: async (ctx) => {
          const rows = await this.db.voice_agent_configs.findMany({ where: { organization_id: ctx.organizationId }, orderBy: { created_at: "desc" }, take: 100 });
          return { status: "ok", configs: rows.map(configRow), count: rows.length };
        },
      }),
      defineAction({
        ...all, name: "ingest_call",
        input: z.object({
          direction: z.enum(["inbound", "outbound"]).catch("inbound"), status: z.enum(STATUSES as [string, ...string[]]).catch("completed"), outcome: z.enum(["resolved", "transferred", "voicemail"]).nullish().catch(null),
          call_sid: text(100), caller_name: text(200), caller_number: text(50), to_number: text(50), language: text(20), agent: text(200), duration_seconds: z.coerce.number().catch(0).transform((n) => Math.max(0, Math.min(86_400, Math.trunc(n)))),
          recording_url: z.httpUrl().max(2000).nullish().catch(null), transcript: text(200_000), conversation_id: z.string().max(64).nullish().catch(null), started_at: moment,
          transcript_turns: z.array(z.unknown()).max(500).nullish().catch(null),
        }),
        run: async (ctx, i) => {
          const turns = (i.transcript_turns ?? []).flatMap((t): Turn[] => {
            const { speaker, content } = (t && typeof t === "object" ? t : {}) as { speaker?: unknown; content?: unknown };
            const words = typeof content === "string" ? content.trim().slice(0, 5000) : "";
            return words ? [{ from: speaker === "agent" ? "agent" : "caller", text: words }] : [];
          });
          const organization_id = ctx.organizationId;
          const linked = i.conversation_id && (await this.db.conversations.count({ where: { id: i.conversation_id, organization_id } }));
          const started_at = i.started_at ?? new Date();
          const over = ENDED.includes(i.status);
          const call = await this.db.calls.create({
            data: {
              organization_id, token_hash: sha256(randomString(40)), direction: i.direction, status: over ? "ended" : "active", call_status: i.status, outcome: i.outcome, call_sid: i.call_sid || null, caller_name: i.caller_name || null, phone: i.caller_number || null, to_number: i.to_number || null,
              language: i.language || "auto", agent: i.agent || null, duration_seconds: i.duration_seconds, recording_url: i.recording_url, raw_transcript: i.transcript || null, conversation_id: linked ? i.conversation_id : null, started_at,
              ended_at: over ? new Date(started_at.getTime() + i.duration_seconds * 1000) : null, transcript: turns as object[],
            },
          });
          return { status: "ok", call_id: call.id, voice_call_id: call.id, turns: turns.length };
        },
      }),
      defineAction({
        ...all, name: "save_agent_config", role: "MANAGER",
        input: z.object({
          config_id: z.string().max(64).nullish(), name: text(200), system_prompt: text(4000), voice_id: text(100), language: text(20), greeting: text(1000), business_name: text(200),
          temperature: z.coerce.number().min(-1e6).max(1e6).transform((n) => Math.max(0, Math.min(2, n))).nullish().catch(null), max_tokens: z.coerce.number().transform((n) => Math.max(1, Math.min(4000, Math.trunc(n)))).nullish().catch(null),
          is_active: z.boolean().nullish(), record_calls: z.boolean().nullish(), autopilot: z.boolean().nullish(), live_sentiment: z.boolean().nullish(),
        }),
        run: async (ctx, i) => {
          const organization_id = ctx.organizationId;
          const old = i.config_id ? await this.db.voice_agent_configs.findFirst({ where: { id: i.config_id, organization_id } }) : null;
          if (i.config_id && !old) throw refuse("CONFIG_NOT_FOUND", "This assistant was not found.");
          const name = i.name || old?.name;
          if (!name) throw refuse("MISSING_NAME", "Give the assistant a name.");
          const metadata: Record<string, unknown> = { ...((old?.metadata ?? {}) as object) };
          for (const key of ["record_calls", "autopilot", "live_sentiment"] as const) if (typeof i[key] === "boolean") metadata[key] = i[key];
          const data = {
            name, system_prompt: i.system_prompt || old?.system_prompt || "You are a helpful voice assistant.", voice_id: i.voice_id ?? old?.voice_id, language: i.language || old?.language || "auto",
            // Emptied on purpose: the usual greeting is said again.
            greeting: i.greeting === undefined ? old?.greeting : i.greeting || null, business_name: i.business_name === undefined ? old?.business_name : i.business_name || null,
            temperature: i.temperature ?? old?.temperature ?? 0.7, max_tokens: i.max_tokens ?? old?.max_tokens ?? 300, is_active: i.is_active ?? old?.is_active ?? true, metadata: metadata as Prisma.InputJsonObject,
          };
          const config = old ? await this.db.voice_agent_configs.update({ where: { id: old.id }, data }) : await this.db.voice_agent_configs.create({ data: { ...data, organization_id } });
          return { status: "ok", config_id: config.id, created: !old, toggles: togglesOf(config) };
        },
      }),
      defineAction({
        ...all, name: "connect_provider", role: "ADMIN", via: ["http"], input: z.object({ account_sid: text(64), auth_token: text(200), from: text(30) }),
        run: async (ctx, { account_sid, auth_token, from }) => {
          // The id becomes part of an address.
          if (!account_sid || !auth_token || !/^\w+$/.test(account_sid)) throw refuse("MISSING_EXTERNAL_CREDS", "Write the account id and the token of your Twilio account.");
          const old = await this.db.integrations.findFirst({ where: { organization_id: ctx.organizationId, identifier: "twilio_voice" }, orderBy: { created_at: "asc" } });
          const additional_settings = { ...settingsOfCard(old), ...(from ? { from } : {}) };
          const data = { name: "Twilio Voice", provider_identifier: account_sid, access_token: auth_token, additional_settings };
          const card = old ? await this.store.save(old.id, { ...data, disabled: false }) : await this.store.create(ctx.organizationId, "twilio_voice", data as never);
          return { status: "ok", channel_id: card.id, stored: true, verified: false, note: "The account is checked when a number is linked." };
        },
      }),
      defineAction({ ...all, name: "analyze_call", input: z.object({ ...pick, audio_url: z.httpUrl().max(2000).nullish().catch(null) }), run: async (ctx, input) => this.analysis.analyze(ctx, await this.one(ctx, input), input.audio_url) }),
    ]);
  }

  private async one(ctx: ActionContext, { call_id, voice_call_id }: { call_id?: string | null; voice_call_id?: string | null }): Promise<calls> {
    const id = voice_call_id || call_id;
    const call = id && (await this.db.calls.findFirst({ where: { id, organization_id: ctx.organizationId } }));
    if (!call) throw refuse("CALL_NOT_FOUND", "This call was not found.");
    return call;
  }

  async dashboard(organization_id: string) {
    const { timezone } = await settingsOf(this.db, organization_id);
    const today = zonedDay(new Date(), timezone);
    const start = (back: number) => momentIn(isoDay(addDays(today, -back)), "00:00", timezone);
    const own = { organization_id };
    const [total_calls, active, resolved, count, length, moods, outcomes, recent, days] = await Promise.all([
      this.db.calls.count({ where: own }),
      this.db.calls.count({ where: { ...own, status: "active" } }),
      this.db.calls.count({ where: { ...own, outcome: { in: ["resolved", "answered", "lead"] } } }),
      this.db.calls.count({ where: { ...own, started_at: { gte: start(0) } } }),
      this.db.calls.aggregate({ where: { ...own, status: "ended", duration_seconds: { gt: 0 } }, _avg: { duration_seconds: true } }),
      this.db.calls.groupBy({ by: ["sentiment"], where: { ...own, sentiment: { not: null } }, _count: true }),
      this.db.calls.groupBy({ by: ["outcome"], where: { ...own, outcome: { not: null } }, _count: true }),
      this.db.calls.findMany({ where: own, orderBy: [{ started_at: "desc" }, { id: "desc" }], take: 10 }),
      this.db.calls.findMany({ where: { ...own, started_at: { gte: start(13) } }, select: { started_at: true, direction: true, status: true, call_status: true, outcome: true }, take: 20_000 }),
    ]);
    const volume = new Map(Array.from({ length: 14 }, (_, i) => [isoDay(addDays(today, i - 13)), { inbound: 0, answered: 0 }]));
    for (const c of days) {
      const at = volume.get(isoDay(zonedDay(c.started_at, timezone)));
      if (!at) continue;
      if (c.direction === "inbound") at.inbound++;
      if (c.status === "ended" && (c.call_status ?? "completed") === "completed" && !["missed", "callback"].includes(c.outcome ?? "")) at.answered++;
    }
    return {
      status: "ok", total_calls, active, completed: total_calls - active, resolved, today: count, avg_duration_seconds: Math.round(length._avg.duration_seconds ?? 0),
      by_sentiment: Object.fromEntries(moods.map((m) => [m.sentiment!, m._count])), by_outcome: Object.fromEntries(outcomes.map((o) => [o.outcome!, o._count])),
      daily: [...volume].map(([date, n]) => ({ date, ...n })), recent: recent.map(row),
    };
  }
}
