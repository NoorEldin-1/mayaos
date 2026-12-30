import { Injectable, Logger } from "@nestjs/common";
import type { operations_intake } from "@prisma/client";
import { Db } from "../../common/db";
import { ApiError, cut } from "../../common/http";
import { Cache } from "../../common/redis";
import { OPEN_TASK } from "../../shared/people";
import { type ActionContext, refuse } from "../actions/registry";
import type { Tx } from "../catalog/core";
import { hasRole } from "../support";
import { APPROVAL_SOURCE, asJson, type Done, executedOf, HubExecutor, suggestedOf, typesOf } from "./executor.service";
import { Governance } from "./governance";
import { hubOf } from "./settings";

const UNDO_SECONDS = 60;
export const RETRY_MAX = 3;
/** Long enough for ten actions that each wait for a network. */
const RETRY_LOCK_SECONDS = 300;
/** Nothing is left to decide in these. */
const DECIDED = ["executed", "cancelled", "auto_executed", "handed_over"];

type Text = string | null | undefined;
type Answer = Record<string, unknown>;

/** What people decide about the things that wait, and what happens then. */
@Injectable()
export class HubDecisions {
  private readonly logger = new Logger("hub");

  constructor(private readonly db: Db, private readonly cache: Cache, private readonly executor: HubExecutor, private readonly governance: Governance) {}

  /** The token makes a second press, or a lost answer asked for again, harmless. */
  async decide(ctx: ActionContext, input: { intake_id?: Text; decision?: Text; decision_token?: Text; note?: Text }): Promise<Answer> {
    const { decision } = input;
    const token = input.decision_token?.trim();
    if (decision !== "approve" && decision !== "reject") throw refuse("INVALID_DECISION", "Choose approve or reject.");
    if (!token) throw refuse("missing_decision_token", "This decision has no key. Reload the page and try again.");
    const user = ctx.me?.user.id ?? null;
    const note = input.note?.trim() ? cut(input.note.trim(), 1000) : null;
    const { id } = await this.one(ctx, input.intake_id);
    const minutes = (await hubOf(this.db, ctx.organizationId)).pending_expiry_minutes;

    // Only the decision happens under the lock. A message to a customer must not be sent from inside a transaction that may still fail.
    const claimed = await this.db.$transaction(async (tx): Promise<{ intake: operations_intake; decisionId: string } | { before: Answer } | "decided" | "expired"> => {
      const intake = await this.locked(tx, id);
      const before = await tx.intake_decisions.findUnique({ where: { intake_id_decision_token: { intake_id: id, decision_token: token } } });
      if (before) return { before: (before.response as Answer | null) ?? { status: "already_decided", intake_id: id } };
      if (DECIDED.includes(intake.intake_status)) return "decided";
      if (intake.intake_status === "expired" || intake.created_at < new Date(Date.now() - minutes * 60_000)) {
        await tx.operations_intake.update({ where: { id }, data: { intake_status: "expired" } });
        await this.closeTask(tx, id);
        return "expired";
      }
      const by = { decided_by: user, decided_at: new Date(), decision_note: note };
      const updated = await tx.operations_intake.update({
        where: { id },
        data: decision === "reject" ? { ...by, intake_status: "cancelled" } : { ...by, intake_status: "executed", executed_actions: asJson(suggestedOf(intake).map((a) => ({ ...a, status: "pending" }))), undo_window_expires_at: new Date(Date.now() + UNDO_SECONDS * 1000) },
      });
      await this.closeTask(tx, id);
      const row = await tx.intake_decisions.create({ data: { organization_id: ctx.organizationId, intake_id: id, decision_token: token, decision, decided_by: user, note } });
      return { intake: updated, decisionId: row.id };
    });
    if (claimed === "decided") throw new ApiError(409, "Somebody already decided about this.", { reason_code: "already_decided" });
    if (claimed === "expired") throw new ApiError(400, "This request has expired.", { reason_code: "intake_expired" });
    if ("before" in claimed) return claimed.before;

    const { intake, decisionId } = claimed;
    if (intake.conversation_id) await this.db.conversations.updateMany({ where: { id: intake.conversation_id }, data: { ai_draft: null } });
    const response: Answer = decision === "reject" ? { status: "cancelled", intake_id: id } : await this.carryOut(intake);
    response.governance_log_id = await this.governance.log({ organizationId: ctx.organizationId, correlationId: intake.correlation_id ?? undefined, channel: intake.channel }, "allowed", "manager_decision", { intakeId: id, payload: { decision, decision_token: token, decided_by: user } });
    await this.db.intake_decisions.update({ where: { id: decisionId }, data: { response: asJson(response) } });
    return response;
  }

  private async carryOut(intake: operations_intake): Promise<Answer> {
    const actions = await this.executor.execute(suggestedOf(intake), intake);
    await this.db.operations_intake.update({ where: { id: intake.id }, data: { executed_actions: asJson(actions) } });
    return { status: "executed", intake_id: intake.id, actions, undo_window_expires_at: intake.undo_window_expires_at, revertible_actions: typesOf(actions, "pending", "running"), irreversible_actions: typesOf(actions, "executed") };
  }

  /** Stops what has not happened yet, and says plainly what can no longer be taken back. */
  async revert(ctx: ActionContext, input: { intake_id?: Text; note?: Text }): Promise<Answer> {
    const { id } = await this.one(ctx, input.intake_id);
    const user = ctx.me?.user.id ?? null;
    const note = input.note?.trim() ? cut(input.note.trim(), 1000) : null;
    const response = await this.db.$transaction(async (tx): Promise<Answer | null> => {
      const intake = await this.locked(tx, id);
      if (!intake.undo_window_expires_at || intake.undo_window_expires_at <= new Date()) return null;
      const before = executedOf(intake);
      const waiting = (a: Done) => a.status === "pending" || a.status === "running";
      const at = new Date().toISOString();
      const after = before.map((a) => (waiting(a) ? { ...a, status: "reverted" as const, reverted_at: at } : a));
      await tx.operations_intake.update({ where: { id }, data: { executed_actions: asJson(after), intake_status: "cancelled", undo_window_expires_at: null, ...(note ? { decision_note: note } : {}) } });
      const answer = { status: "reverted", intake_id: id, reverted_actions: typesOf(before, "pending", "running"), irreversible_actions: typesOf(before, "executed") };
      await tx.intake_decisions.create({ data: { organization_id: ctx.organizationId, intake_id: id, decision: "revert", decided_by: user, note, response: asJson(answer) } });
      return answer;
    });
    if (!response) throw refuse("undo_window_expired", "The time to undo this is over.", { intake_id: id });
    response.governance_log_id = await this.governance.log({ organizationId: ctx.organizationId }, "allowed", "manager_decision", { intakeId: id, payload: { decision: "revert", decided_by: user } });
    return response;
  }

  /** Does again what failed. What was done stays done. */
  async retry(ctx: ActionContext, input: { intake_id?: Text; force?: boolean | null; action_indices?: number[] | null; include_pending?: boolean | null }): Promise<Answer> {
    const { id } = await this.one(ctx, input.intake_id);
    if (input.force && !(ctx.me && hasRole(ctx.me.role, "ADMIN"))) throw refuse("permission_denied", "Only an admin can force this.");
    const answer = await this.cache.withLock(`hub-retry:${id}`, RETRY_LOCK_SECONDS, () => this.again(id, input));
    if (!answer) throw new ApiError(409, "Somebody is already trying this again.", { reason_code: "retry_in_progress" });
    return answer;
  }

  private async again(id: string, input: { force?: boolean | null; action_indices?: number[] | null; include_pending?: boolean | null }): Promise<Answer> {
    const intake = await this.db.operations_intake.findUniqueOrThrow({ where: { id } });
    if (intake.intake_status === "expired") throw new ApiError(400, "This request has expired.", { reason_code: "intake_expired" });
    if (intake.retry_count >= RETRY_MAX && !input.force) throw refuse("retry_budget_exceeded", "This was tried again too many times.", { retry_count: intake.retry_count, retry_max: RETRY_MAX });
    const executed = executedOf(intake);
    const retry_count = intake.retry_count + 1;
    const retried: Done[] = [];
    const skipped: { index: number; reason: string }[] = [];
    // Counted first: a run that breaks in the middle has used its turn.
    await this.db.operations_intake.update({ where: { id }, data: { retry_count } });
    for (const [index, action] of executed.entries()) {
      const chosen = input.action_indices ? input.action_indices.includes(index) : action.status === "failed" || (Boolean(input.include_pending) && (action.status === "pending" || action.status === "running"));
      if (!chosen) continue;
      if (action.status === "executed") skipped.push({ index, reason: "already_executed" });
      else if (action.last_error_class === "permanent" && !input.force) skipped.push({ index, reason: "permanent_error_requires_force" });
      else {
        const [result] = await this.executor.execute([{ type: action.type, parameters: action.parameters }], intake);
        const next = { ...result, index, retry_attempt: retry_count, retried_at: new Date().toISOString() };
        executed[index] = next;
        retried.push(next);
        await this.db.operations_intake.update({ where: { id }, data: { executed_actions: asJson(executed) } });
      }
    }
    return { intake_id: id, retried, skipped, retry_count, retry_max: RETRY_MAX };
  }

  /** What waited longer than the workspace allows. One line in the log for each round. */
  async expire(): Promise<void> {
    const orgs = await this.db.operations_intake.findMany({ where: { intake_status: "pending_approval" }, distinct: ["organization_id"], select: { organization_id: true } });
    for (const { organization_id } of orgs) {
      try {
        const minutes = (await hubOf(this.db, organization_id)).pending_expiry_minutes;
        const old = { organization_id, intake_status: "pending_approval", created_at: { lt: new Date(Date.now() - minutes * 60_000) } };
        const rows = await this.db.operations_intake.findMany({ where: old, select: { id: true } });
        if (!rows.length) continue;
        const ids = rows.map((r) => r.id);
        const { count } = await this.db.operations_intake.updateMany({ where: { ...old, id: { in: ids } }, data: { intake_status: "expired" } });
        await this.db.work_tasks.updateMany({ where: { organization_id, source: APPROVAL_SOURCE, intake_id: { in: ids }, status: { in: OPEN_TASK } }, data: { status: "done", completed_at: new Date() } });
        if (count) await this.governance.log({ organizationId: organization_id }, "blocked", "intake_expired", { code: "INTAKE_EXPIRED", human: `${count} pending intake(s) expired.`, payload: { expired: count, pending_expiry_minutes: minutes } });
      } catch (e) {
        this.logger.error(`expire ${organization_id}: ${(e as Error).message}`);
      }
    }
  }

  /** The task that said "somebody must decide" has done its work. */
  private async closeTask(tx: Tx, intakeId: string): Promise<void> {
    await tx.work_tasks.updateMany({ where: { source: APPROVAL_SOURCE, intake_id: intakeId, status: { in: OPEN_TASK } }, data: { status: "done", completed_at: new Date() } });
  }

  private async locked(tx: Tx, id: string): Promise<operations_intake> {
    await tx.$queryRaw`SELECT id FROM operations_intake WHERE id = ${id} FOR UPDATE`;
    return tx.operations_intake.findUniqueOrThrow({ where: { id } });
  }

  private async one(ctx: ActionContext, id: Text): Promise<operations_intake> {
    const intake = id ? await this.db.operations_intake.findFirst({ where: { id, organization_id: ctx.organizationId } }) : null;
    if (!intake) throw refuse("NOT_FOUND", "This request was not found.");
    return intake;
  }
}
