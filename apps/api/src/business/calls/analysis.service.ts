import { Injectable } from "@nestjs/common";
import type { calls } from "@prisma/client";
import { z } from "zod";
import { type AiCallMeta, aiError, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { cut } from "../../common/http";
import { safeFetch } from "../../common/ssrf";
import { IntegrationsService } from "../../integrations/integrations.service";
import type { ActionContext } from "../actions/registry";
import { Events } from "../events";
import { newCorrelation } from "../hub/governance";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, LANGUAGE } from "../support";
import type { Turn } from "./voice";

const SENTIMENTS = ["positive", "neutral", "negative", "mixed"];
const LEVELS = ["standard", "important", "urgent"];
const ROUTES = ["sales", "finance", "hr", "marketing", "ticketing", "general"];
/** What Whisper takes at most. */
const SOUND = 25 * 1024 * 1024;

/** The part of the answer that both ways of reading a call ask for. */
export const ANALYSIS_SHAPE =
  '"sentiment":"positive|neutral|negative|mixed","intent":"primary intent of the caller","category":"category of the call","criticality":"standard|important|urgent","action_items":[{"title":"...","description":"...","assignee":null}],"tags":["tag1","tag2"],"module_routing":"sales|finance|hr|marketing|ticketing|general"';

export interface Reading {
  summary: string | null;
  sentiment: string | null;
  intent: string | null;
  category: string | null;
  criticality: string;
  module_routing: string;
  tags: string[];
  action_items: { title: string; description: string | null; assignee: string | null }[];
}
const words = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? cut(v.trim(), max) : null);
const one = (v: unknown, allowed: string[]): string | null => (typeof v === "string" && allowed.includes(v) ? v : null);

/** One strange value of the model must not lose the rest. */
export function readingOf(json: unknown): Reading {
  const raw = (json && typeof json === "object" && !Array.isArray(json) ? json : {}) as Record<string, unknown>;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 20) : []);
  return {
    summary: words(raw.summary, 2000), sentiment: one(raw.sentiment, SENTIMENTS), intent: words(raw.intent, 250), category: words(raw.category, 250),
    criticality: one(raw.criticality, LEVELS) ?? "standard", module_routing: one(raw.module_routing, ROUTES) ?? "general",
    tags: [...new Set(list(raw.tags).flatMap((t) => words(t, 60) ?? []))],
    action_items: list(raw.action_items).flatMap((item) => {
      const it = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const title = words(it.title, 200);
      return title ? [{ title, description: words(it.description, 1000), assignee: words(it.assignee, 200) }] : [];
    }),
  };
}

/** What was meant in a call: its summary, the mood, what to do next, and who should do it. */
@Injectable()
export class CallAnalysis {
  constructor(private readonly db: Db, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly store: IntegrationsService, private readonly events: Events) {}

  async analyze(ctx: ActionContext, call: calls, audioUrl?: string | null) {
    const id = { call_id: call.id, voice_call_id: call.id };
    const meta: AiCallMeta = { organizationId: call.organization_id, userId: ctx.me?.user.id, fn: "ai-voice-analysis", module: "support", skill: "analyze_call" };
    const heard = await this.heard(call, meta, audioUrl);
    if (heard === null) return { status: "ok", ...id, skipped: true, reason: "transcription_failed", ai_failure: true, ai_error: aiError(meta, true) };
    if (!heard.trim()) return { status: "ok", ...id, skipped: true, reason: "no_transcript", ai_failure: false };
    const system = [
      await this.prompts.systemFor("support", call.organization_id),
      `Analyze this voice call transcript in ${LANGUAGE[call.language] ?? "the language of the caller"} and return a JSON object with: {"summary":"2-3 sentence summary of the call",${ANALYSIS_SHAPE}}. Keep the listed words in English. ${FACTS} Respond ONLY with valid JSON, no markdown.`,
    ].join("\n\n");
    const json = await this.ai.json(meta, system, `Transcript:\n${heard.slice(0, 60_000)}\n\nCall metadata: direction=${call.direction}, duration_sec=${call.duration_seconds ?? 0}.`, z.record(z.string(), z.unknown()), { temperature: 0.2, maxTokens: 1500 });
    // The call stays as it was, so it can simply be tried again.
    if (!json) return { status: "ok", ...id, ai_failure: true, ai_error: aiError(meta, true) };
    const read = readingOf(json);
    await this.save(call, read, meta.model);
    return { status: "ok", ai_failure: false, ...id, summary: read.summary, sentiment: read.sentiment, criticality: read.criticality, module_routing: read.module_routing, action_items: read.action_items.length };
  }

  async save(call: calls, read: Reading, model?: string): Promise<void> {
    await this.db.calls.update({ where: { id: call.id }, data: { ...read, ai_model: model ?? null } });
    await this.route(call, read);
  }

  /** What is left to do waits for a decision in the operations hub: once for each call, however often it is read. */
  private async route(call: calls, read: Reading): Promise<void> {
    if (!call.conversation_id && !(call.call_sid && read.action_items.length)) return;
    const organization_id = call.organization_id;
    const key = { organization_id_chunk_key: { organization_id, chunk_key: `voice:${call.id}` } };
    const data = {
      ai_suggested_actions: read.action_items.map(({ title, description }) => ({ type: "create_task", parameters: { title, description, priority: read.criticality === "urgent" ? "urgent" : read.criticality === "important" ? "high" : "normal" } })),
      tag: read.module_routing, criticality_score: read.criticality === "urgent" ? 0.9 : read.criticality === "important" ? 0.7 : 0.5, subject: cut(read.summary ?? "", 255) || null,
    };
    const before = await this.db.operations_intake.findUnique({ where: key });
    if (before) {
      // Somebody has decided already: a second reading does not ask again.
      if (before.intake_status === "pending_approval") await this.db.operations_intake.update({ where: { id: before.id }, data });
      return;
    }
    await this.db.operations_intake.create({ data: { ...data, organization_id, conversation_id: call.conversation_id, chunk_key: `voice:${call.id}`, intake_status: "pending_approval", channel: "voice_call", source_type: "voice_analysis", correlation_id: newCorrelation(), link: "/call-center" } });
    await this.events.tellManagers(organization_id, "ops_approval_needed", `A call needs a decision: ${call.caller_name || call.phone || "Unknown caller"}`, "/operations-hub#approvals");
  }

  /** The turns, else the text in one piece, else the recording. Null when the recording could not be read, "" when there is nothing. */
  private async heard(call: calls, meta: AiCallMeta, audioUrl?: string | null): Promise<string | null> {
    const turns = call.transcript as unknown as Turn[];
    // A greeting nobody answered says nothing.
    if (turns.some((t) => t.from === "caller")) return turns.map((t) => `${t.from === "caller" ? "Caller" : "AI Agent"}: ${t.text}`).join("\n");
    if (call.raw_transcript?.trim()) return call.raw_transcript;
    const url = audioUrl || call.recording_url;
    if (!url) return "";
    const sound = await this.recording(call.organization_id, url);
    return sound && this.ai.transcribe({ ...meta, skill: "transcribe" }, sound, "call.mp3");
  }

  /** The telephone company gives its recordings only to the owner of the account. */
  async recording(organizationId: string, address: string): Promise<Buffer | null> {
    try {
      const url = new URL(address);
      const headers: Record<string, string> = {};
      if (url.protocol === "https:" && url.hostname === "api.twilio.com") {
        const row = await this.db.integrations.findFirst({ where: { organization_id: organizationId, identifier: "twilio_voice" } });
        const card = row && this.store.open(row);
        if (card?.access_token) headers.Authorization = `Basic ${Buffer.from(`${card.provider_identifier}:${card.access_token}`).toString("base64")}`;
        if (!/\.\w{3}$/.test(url.pathname)) url.pathname += ".mp3";
      }
      const { status, body } = await safeFetch(url.toString(), { headers }, SOUND);
      return status < 300 && body.length ? body : null;
    } catch {
      return null;
    }
  }
}
