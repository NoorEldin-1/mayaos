import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction } from "../actions/registry";
import { flag, id } from "../catalog/core";
import { CollectionsService, TONES } from "./collections.service";
import { amount, day, INSTALLMENTS, words } from "./fields";

const within = (low: number, high: number) => z.coerce.number().transform((n) => Math.min(high, Math.max(low, n))).nullish();

@Injectable()
export class CollectionsActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly work: CollectionsService) {}

  onModuleInit(): void {
    const base = { engine: "Collections", module: "collections", role: "MANAGER" } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
    const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    const { work } = this;
    const about = { case_id: id.nullish() };
    this.registry.register([
      defineAction({ ...write, name: "risk_score", risk: "safe", reads: true, input: z.object({ ...about, force_rescore: flag }), run: (ctx, input) => work.score(ctx, input.case_id, Boolean(input.force_rescore)) }),
      defineAction({ ...write, name: "generate_reminder", input: z.object({ ...about, tone: z.enum(TONES).nullish(), channel: z.enum(["email", "whatsapp", "sms"]).nullish(), force: flag }), run: (ctx, input) => work.remind(ctx, input) }),
      defineAction({ ...write, name: "propose_settlement", input: z.object({ ...about, max_discount_pct: z.coerce.number().nullish(), expires_days: within(1, 90) }), run: (ctx, input) => work.settle(ctx, input) }),
      defineAction({ ...write, name: "create_collection_plan", input: z.object({ ...about, ...INSTALLMENTS }), run: (ctx, input) => work.plan(ctx, input) }),
      defineAction({ ...write, name: "route_assignment", risk: "safe", input: z.object({ ...about, user_id: id.nullish() }), run: (ctx, input) => work.assign(ctx, input.case_id, input.user_id) }),
      defineAction({ ...read, name: "analyze_portfolio", input: z.object({}), run: (ctx) => work.portfolio(ctx) }),
      defineAction({ ...read, name: "detect_payment_intent", input: z.object({ message_text: words(5000) }), run: (ctx, input) => work.intent(ctx, input.message_text) }),
      defineAction({ ...read, name: "recommend_strategy", input: z.object({ ...about, risk_score: within(0, 100) }), run: (ctx, input) => work.strategy(ctx, input.case_id, input.risk_score) }),
      defineAction({ ...read, name: "select_channel", input: z.object(about), run: (ctx, input) => work.channel(ctx.organizationId, input.case_id) }),
      defineAction({ ...write, name: "record_promise_to_pay", risk: "safe", input: z.object({ ...about, promise_date: day, promise_amount: amount, notes: words(2000) }), run: (ctx, input) => work.promise(ctx, input) }),
      defineAction({ ...write, name: "handle_dispute", input: z.object({ ...about, reason: words(2000), resolved: flag }), run: (ctx, input) => work.dispute(ctx, input) }),
      defineAction({ ...read, name: "generate_payment_link", input: z.object({ ...about, amount }), run: (ctx, input) => work.paymentLink(ctx.organizationId, input.case_id) }),
      defineAction({ ...read, name: "prioritize_worklist", input: z.object({ assignee_id: id.nullish(), limit: within(1, 200) }), run: (ctx, input) => work.worklist(ctx.organizationId, input.assignee_id, Math.trunc(input.limit ?? 20)) }),
      defineAction({ ...read, name: "measure_recovery_attribution", input: z.object({ window_days: within(1, 365) }), run: (ctx, input) => work.attribution(ctx.organizationId, Math.trunc(input.window_days ?? 30)) }),
      defineAction({ ...write, name: "escalate_legal", risk: "critical", input: z.object({ ...about, escalation_type: z.enum(["legal", "write_off"]).nullish() }), run: (ctx, input) => work.legal(ctx, input.case_id, input.escalation_type ?? "legal") }),
    ]);
  }
}
