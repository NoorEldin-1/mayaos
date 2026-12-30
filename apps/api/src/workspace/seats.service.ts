import { Injectable } from "@nestjs/common";
import type { organization_invitations, Prisma, user_organizations, workspace_seats } from "@prisma/client";
import { loadPlans } from "../billing/plans";
import { Events } from "../business/events";
import { Db } from "../common/db";
import { found, invalid } from "../common/http";
import { LICENSING, tierOf } from "../licensing/config";

type Tx = Prisma.TransactionClient;

/**
 * Who holds a place in a workspace. Only active seats and open invitations use up the plan;
 * a paused or reclaimed seat gives its place back and the person keeps their account and data.
 */
@Injectable()
export class SeatsService {
  constructor(private readonly db: Db, private readonly events: Events) {}

  /** Places are handed out one at a time, or two people could take the last one together. */
  async lock(tx: Tx, organizationId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`seats:${organizationId}`}))`;
  }

  /** Null means no limit. Plans limit nobody until billing is enforced; a limit written for one workspace always counts. */
  async limit(organizationId: string): Promise<number | null> {
    const org = await this.db.organizations.findFirst({ where: { id: organizationId }, select: { seat_limit: true, subscription_tier: true, trial_ends_at: true } });
    if (!org) return null;
    if (org.seat_limit !== null) return org.seat_limit;
    return LICENSING.enforced() ? this.ofPlan(tierOf(org)) : null;
  }

  /** The plan counts the people beside the owner. */
  async ofPlan(plan: string): Promise<number | null> {
    const extra = (await loadPlans(this.db))[plan]?.team_members ?? -1;
    return extra < 0 ? null : extra + 1;
  }

  /** Members in a working seat. Somebody without a row counts, so a missing row never gives a place away. */
  occupied(organizationId: string, tx: Tx = this.db): Promise<number> {
    return tx.user_organizations.count({ where: { organization_id: organizationId, disabled: false, user: { deleted_at: null }, OR: [{ seat: null }, { seat: { status: "active" } }] } });
  }

  async used(organizationId: string, tx: Tx = this.db): Promise<number> {
    const waiting = await tx.organization_invitations.count({ where: { organization_id: organizationId, accepted_at: null, expires_at: { gt: new Date() } } });
    return (await this.occupied(organizationId, tx)) + waiting;
  }

  /** An open invitation holds a place, so no more people are invited than can come in. */
  async canAdd(organizationId: string, tx: Tx = this.db): Promise<boolean> {
    const limit = await this.limit(organizationId);
    return limit === null || (await this.used(organizationId, tx)) < limit;
  }

  /** The invitation already holds its place; this fails only when the plan shrank meanwhile. */
  async canAccept(organizationId: string, tx: Tx = this.db): Promise<boolean> {
    const limit = await this.limit(organizationId);
    return limit === null || (await this.occupied(organizationId, tx)) < limit;
  }

  async assign(member: Pick<user_organizations, "id" | "organization_id">, tx: Tx = this.db): Promise<workspace_seats> {
    const seat = await tx.workspace_seats.findUnique({ where: { member_id: member.id } });
    if (seat) return seat.status === "active" ? seat : this.reopen(seat, tx);
    return tx.workspace_seats.create({ data: { organization_id: member.organization_id, member_id: member.id } });
  }

  async reserveForInvitation(invitation: Pick<organization_invitations, "id" | "organization_id">, tx: Tx = this.db): Promise<workspace_seats> {
    return tx.workspace_seats.upsert({ where: { invitation_id: invitation.id }, create: { organization_id: invitation.organization_id, invitation_id: invitation.id, status: "pending" }, update: {} });
  }

  /** The place an invitation held becomes the seat of the person, not a second one. */
  async convertInvitation(invitation: Pick<organization_invitations, "id">, member: Pick<user_organizations, "id" | "organization_id">, tx: Tx = this.db): Promise<workspace_seats> {
    const reserved = await tx.workspace_seats.findUnique({ where: { invitation_id: invitation.id } });
    const own = await tx.workspace_seats.findUnique({ where: { member_id: member.id } });
    if (reserved && !own) return tx.workspace_seats.update({ where: { id: reserved.id }, data: { member_id: member.id, invitation_id: null, status: "active", assigned_at: new Date() } });
    if (reserved) await tx.workspace_seats.delete({ where: { id: reserved.id } });
    return this.assign(member, tx);
  }

  /** For somebody who is away. Frees the place and deletes nothing. */
  async pause(organizationId: string, seatId: string, actingUserId: string | null, reason: string | null = null): Promise<workspace_seats> {
    const seat = await this.manageable(organizationId, seatId, actingUserId, "paused", "You cannot pause your own seat.");
    if (seat.status === "paused") return seat;
    const next = await this.db.workspace_seats.update({ where: { id: seat.id }, data: { status: "paused", paused_at: new Date(), paused_reason: reason } });
    await this.record("seat_paused", seat, actingUserId);
    return next;
  }

  async resume(organizationId: string, seatId: string, actingUserId: string | null): Promise<workspace_seats> {
    const seat = await this.one(organizationId, seatId);
    if (seat.status === "active") return seat;
    if (!seat.member_id) throw invalid({ seat: "This place is held for an invitation." });
    const next = await this.db.$transaction(async (tx) => {
      await this.lock(tx, organizationId);
      return this.reopen(seat, tx);
    });
    await this.record("seat_resumed", seat, actingUserId);
    return next;
  }

  /** Gives the place back while the person stays on the team list. */
  async reclaim(organizationId: string, seatId: string, actingUserId: string | null): Promise<workspace_seats> {
    const seat = await this.manageable(organizationId, seatId, actingUserId, "reclaimed", "You cannot reclaim your own seat.");
    const next = await this.db.workspace_seats.update({ where: { id: seat.id }, data: { status: "reclaimed", released_at: new Date() } });
    await this.record("seat_reclaimed", seat, actingUserId);
    return next;
  }

  /** The person left or the invitation was taken back: nothing is held for anyone. */
  async release(where: { member_id: string } | { invitation_id: string }, tx: Tx = this.db): Promise<void> {
    await tx.workspace_seats.deleteMany({ where });
  }

  /** Gives a row to every member and open invitation that has none. Answers how many were missing. */
  async reconcile(organizationId: string): Promise<number> {
    const [members, invitations] = await Promise.all([
      this.db.user_organizations.findMany({ where: { organization_id: organizationId, seat: null }, select: { id: true } }),
      this.db.organization_invitations.findMany({ where: { organization_id: organizationId, accepted_at: null, expires_at: { gt: new Date() }, seat: null }, select: { id: true } }),
    ]);
    if (!members.length && !invitations.length) return 0;
    const { count } = await this.db.workspace_seats.createMany({
      data: [...members.map((m) => ({ organization_id: organizationId, member_id: m.id })), ...invitations.map((i) => ({ organization_id: organizationId, invitation_id: i.id, status: "pending" }))],
      skipDuplicates: true,
    });
    return count;
  }

  /** Taking a seat again is handing out a place, so the plan is asked again. */
  private async reopen(seat: workspace_seats, tx: Tx): Promise<workspace_seats> {
    const limit = await this.limit(seat.organization_id);
    if (limit !== null && (await this.used(seat.organization_id, tx)) >= limit) throw invalid({ seat: "Your plan has no free seat. Upgrade or release a seat first." });
    return tx.workspace_seats.update({ where: { id: seat.id }, data: { status: "active", paused_at: null, paused_reason: null, released_at: null } });
  }

  private async one(organizationId: string, id: string) {
    return found(await this.db.workspace_seats.findFirst({ where: { id, organization_id: organizationId }, include: { member: { select: { role: true, user_id: true, user: { select: { name: true } } } } } }));
  }

  /** Without the owner's seat a workspace would be locked out of itself. */
  private async manageable(organizationId: string, id: string, actingUserId: string | null, what: string, own: string) {
    const seat = await this.one(organizationId, id);
    if (!seat.member) throw invalid({ seat: "This place is held for an invitation." });
    if (seat.member.role === "SUPERADMIN") throw invalid({ seat: `The workspace owner's seat cannot be ${what}.` });
    if (actingUserId && seat.member.user_id === actingUserId) throw invalid({ seat: own });
    return seat;
  }

  private record(action: string, seat: { id: string; organization_id: string; member?: { user: { name: string | null } } | null }, userId: string | null): Promise<void> {
    return this.events.record(seat.organization_id, userId, action, "team", seat.id, seat.member?.user.name);
  }
}
