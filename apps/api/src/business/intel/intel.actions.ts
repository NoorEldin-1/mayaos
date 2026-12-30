import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { aiError, type AiCallMeta, AiSpine } from "../../ai/spine.service";
import { Db } from "../../common/db";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { WorkspacePrompts } from "../onboarding/prompts.service";
import { FACTS, LANGUAGE, settingsOf } from "../support";
import { grounded } from "./numbers";
import { BusinessReporter } from "./reporter.service";

const said = z.string().catch("");
const list = z.array(z.unknown()).catch([]).transform((all) => all.filter((v): v is string => typeof v === "string" && v.trim() !== "").slice(0, 30));
const INSIGHTS = z.object({ summary: said, insights: list, recommendations: list });
const REPORT = z.object({ executive_summary: said, highlights: list, risks: list, recommendations: list });
const REPORTS = ["executive_summary", "detailed", "quarterly", "annual"];
const COUNTED = "State a number only as it stands in the data. Never compute, estimate or promise another one.";
const language = z.enum(["ar", "en"]).nullish().catch(null);
const TITLES = { insights: "Given these numbers of the whole business (finance, sales, support, collections, staff, time, AI)", report: "from the numbers, the income by day and the best customers" };

/** The AI only talks about the numbers. They are counted first, and are there when it does not answer. */
@Injectable()
export class IntelActions implements OnModuleInit {
  constructor(private readonly db: Db, private readonly registry: ActionRegistry, private readonly ai: AiSpine, private readonly prompts: WorkspacePrompts, private readonly reporter: BusinessReporter) {}

  onModuleInit(): void {
    const read = { engine: "BusinessIntel", module: "business-intel", role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"] } as const;
    this.registry.register([
      defineAction({ ...read, name: "generate_insights", reads: true, input: z.object({ language }), run: (ctx, input) => this.insights(ctx, input.language) }),
      defineAction({ ...read, name: "generate_report", input: z.object({ report_type: z.string().max(40).nullish(), days: z.coerce.number().int().min(1).max(365).nullish(), language }), run: (ctx, input) => this.report(ctx, input) }),
      defineAction({ ...read, name: "ask_assistant", input: z.object({ question: z.string().nullish(), language }), run: (ctx, input) => this.answer(ctx, input.question, input.language) }),
    ]);
  }

  private async insights(ctx: ActionContext, inWords?: string | null) {
    const snapshot = await this.reporter.snapshot(ctx);
    const { answer, ...failure } = await this.ask(ctx, "generate_insights", `${TITLES.insights}, return ONLY JSON: {"summary":"...","insights":["..."],"recommendations":["..."]}. ${COUNTED}`, { snapshot }, INSIGHTS, 1200, inWords);
    const { read, left_out } = grounded(snapshot);
    const told = { summary: read(answer?.summary ?? ""), insights: each(answer?.insights, read), recommendations: each(answer?.recommendations, read) };
    return { status: "ok", snapshot, ...told, left_out: left_out(), ...failure };
  }

  private async report(ctx: ActionContext, input: { report_type?: string | null; days?: number | null; language?: string | null }) {
    const report_type = REPORTS.includes(input.report_type ?? "") ? input.report_type! : REPORTS[0];
    const [snapshot, revenue_trend, top_customers] = await Promise.all([this.reporter.snapshot(ctx), this.reporter.revenueTrend(ctx, input.days ?? 30), this.reporter.topCustomers(ctx, 5)]);
    const facts = { snapshot, revenue_trend, top_customers };
    const { answer, ...failure } = await this.ask(ctx, "generate_report", `Write a business report (${report_type.replace("_", " ")}) ${TITLES.report}. Return ONLY JSON: {"executive_summary":"...","highlights":["..."],"risks":["..."],"recommendations":["..."]}. ${COUNTED}`, facts, REPORT, 1800, input.language);
    const { read, left_out } = grounded(facts);
    const told = { executive_summary: read(answer?.executive_summary ?? ""), highlights: each(answer?.highlights, read), risks: each(answer?.risks, read), recommendations: each(answer?.recommendations, read) };
    return { status: "ok", report_type, ...facts, ...told, left_out: left_out(), ...failure };
  }

  private async answer(ctx: ActionContext, asked: string | null | undefined, inWords?: string | null) {
    const question = asked?.trim().slice(0, 2000);
    if (!question) throw refuse("MISSING_QUESTION", "Write your question first.");
    const snapshot = await this.reporter.snapshot(ctx);
    const meta = this.meta(ctx, "ask_assistant");
    const system = [
      await this.prompts.systemFor("operations", ctx.organizationId),
      "You are the adviser of this business and talk with somebody who works in it. Answer in a natural, helpful tone, briefly and to the point, in plain text without headings.",
      `The numbers of the business now, as data: ${JSON.stringify(snapshot)}`,
      `${COUNTED} When a number that was asked for is not there, say that you do not have it. An empty section is switched off or not open to this person: say so when asked about it. What the numbers do not cover you may answer with practical advice, without numbers.`,
      `Answer in the language of the question${inWords ? `; if unclear, in ${LANGUAGE[inWords]}` : ""}.`,
    ].join("\n\n");
    const text = await this.ai.text(meta, system, question, { temperature: 0.4, maxTokens: 1200 });
    const { read, left_out } = grounded([snapshot, question]);
    const answer = read(text ?? "");
    const failed = !answer;
    return {
      status: "ok", answer, data_sources: Object.entries(snapshot).filter(([, v]) => Object.keys(v).length).map(([k]) => k), left_out: left_out(), ai_failure: failed, ai_error: text && failed ? "unfounded_numbers" : aiError(meta, failed),
    };
  }

  private meta = (ctx: ActionContext, skill: string): AiCallMeta => ({ organizationId: ctx.organizationId, userId: ctx.me?.user.id ?? null, fn: "ai-business-intel", module: "business-intel", skill });

  private async ask<T>(ctx: ActionContext, skill: string, task: string, facts: object, schema: z.ZodType<T>, maxTokens: number, inWords?: string | null) {
    const meta = this.meta(ctx, skill);
    const words = LANGUAGE[inWords ?? (await settingsOf(this.db, ctx.organizationId)).language ?? ""];
    const system = [await this.prompts.systemFor("operations", ctx.organizationId), task, FACTS, words && `Write in ${words}.`].filter(Boolean).join("\n\n");
    const answer = await this.ai.json(meta, system, JSON.stringify(facts), schema, { temperature: 0.4, maxTokens });
    return { answer, ai_failure: !answer, ai_error: aiError(meta, !answer) };
  }
}

const each = (texts: string[] | undefined, read: (text: string) => string): string[] => (texts ?? []).map(read).filter(Boolean);
