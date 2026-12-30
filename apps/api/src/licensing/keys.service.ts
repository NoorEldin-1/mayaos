import { Injectable, Logger } from "@nestjs/common";
import { type license_keys, type licenses, Prisma, type users } from "@prisma/client";
import { Db } from "../common/db";
import { eachOf } from "../common/each";
import { cut, found } from "../common/http";
import { keyHash, looksValid, newKey, prefixOf } from "./keygen";
import { Licenses } from "./licenses.service";

export const KEY_STATUSES = ["issued", "active", "suspended", "revoked", "expired"] as const;
export type KeyStatus = (typeof KEY_STATUSES)[number];
export interface KeyFacts {
  plan?: string | null;
  seats?: number | null;
  modules?: string[] | null;
  max_activations?: number;
  valid_until?: Date | null;
  issued_to_email?: string | null;
  reseller_ref?: string | null;
  notes?: string | null;
}
type Admin = Pick<users, "id" | "email"> | null;

/** Keys sold outside the program. The key itself exists once, in the answer that makes it. */
@Injectable()
export class LicenseKeys {
  constructor(private readonly db: Db, private readonly licenses: Licenses) {}

  async issue(count: number, { modules, ...facts }: KeyFacts, by: Admin): Promise<{ plaintext: string; key: license_keys }[]> {
    const made: { plaintext: string; key: license_keys }[] = [];
    for (let i = 0; i < Math.max(1, count); i++) {
      const plaintext = newKey();
      const key = await this.db.license_keys.create({ data: { ...facts, modules: modules ?? Prisma.DbNull, key_hash: keyHash(plaintext), key_prefix: prefixOf(plaintext), valid_from: new Date(), issued_by: by?.id } });
      made.push({ plaintext, key });
    }
    return made;
  }

  /** Null whatever is wrong with the key, so that nobody learns which keys exist. */
  async activate(plaintext: string, organizationId: string, about: { fingerprint?: string | null; ip?: string | null; user_agent?: string | null } = {}): Promise<licenses | null> {
    if (!looksValid(plaintext)) return null;
    const hash = keyHash(plaintext);
    const known = await this.db.license_keys.findUnique({ where: { key_hash: hash } });
    const org = known && (await this.db.organizations.findFirst({ where: { id: organizationId } }));
    if (!known || !org) return null;
    const license = await this.licenses.ensure(org);
    const outcome = await this.db.$transaction(async (tx) => {
      // The last activation of a key is given to one of two, not to both.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`license-key:${known.id}`}))`;
      const key = await tx.license_keys.findUniqueOrThrow({ where: { id: known.id } });
      if (await tx.license_key_activations.count({ where: { license_key_id: key.id, organization_id: org.id, deactivated_at: null } })) return "again" as const;
      const now = new Date();
      if (!["issued", "active"].includes(key.status) || key.activation_count >= key.max_activations || (key.valid_from && key.valid_from > now) || (key.valid_until && key.valid_until <= now)) return null;
      await tx.license_key_activations.create({ data: { license_key_id: key.id, organization_id: org.id, fingerprint: about.fingerprint, ip: about.ip, user_agent: about.user_agent && cut(about.user_agent, 512) } });
      await tx.license_keys.update({ where: { id: key.id }, data: { activation_count: { increment: 1 }, status: "active" } });
      const plan = key.plan ?? org.subscription_tier;
      await tx.organizations.update({ where: { id: org.id }, data: { subscription_tier: plan, seat_limit: key.seats, ...(plan === "FREE" ? { trial_ends_at: key.valid_until, subscription_expires_at: null } : { subscription_expires_at: key.valid_until }) } });
      await tx.licenses.update({ where: { id: license.id }, data: { source: "key", status: "active", grace_until: null, modules_override: (key.modules as Prisma.InputJsonValue | null) ?? Prisma.DbNull } });
      return key;
    });
    if (!outcome) return null;
    if (outcome !== "again") await this.licenses.record(license, "key_activated", { to: { key_prefix: outcome.key_prefix, plan: outcome.plan, seats: outcome.seats, valid_until: outcome.valid_until } });
    return this.licenses.sync(org.id);
  }

  owner(organizationId: string) {
    return this.licenses.org(organizationId);
  }

  /** What closes a key closes the workspaces that opened with it. Answers how many. */
  async setStatus(id: string, status: KeyStatus, meta: Record<string, unknown> = {}, by: Admin = null): Promise<number> {
    const key = found(await this.db.license_keys.findUnique({ where: { id } }));
    await this.db.license_keys.update({ where: { id }, data: { status } });
    if (status !== "revoked" && status !== "suspended" && status !== "expired") return 0;
    const live = await this.db.license_key_activations.findMany({ where: { license_key_id: id, deactivated_at: null } });
    // A workspace that pays by itself since then does not hang on the key any more.
    const held = await this.db.licenses.findMany({ where: { organization_id: { in: live.map((a) => a.organization_id) }, source: { not: "subscription" } } });
    for (const license of held) {
      await this.db.licenses.update({ where: { id: license.id }, data: { status, state: status, grace_until: null } });
      await this.licenses.record(license, `key_${status}`, { from: { status: license.state }, to: { status }, meta: { key_prefix: key.key_prefix, ...meta }, by });
    }
    if (status === "revoked") await this.db.license_key_activations.updateMany({ where: { license_key_id: id, deactivated_at: null }, data: { deactivated_at: new Date() } });
    return held.length;
  }

  /** Gives one place of the key back, for a workspace that moved. */
  async deactivate(activationId: string): Promise<void> {
    const { count } = await this.db.license_key_activations.updateMany({ where: { id: activationId, deactivated_at: null }, data: { deactivated_at: new Date() } });
    if (!count) return;
    const { license_key_id } = await this.db.license_key_activations.findUniqueOrThrow({ where: { id: activationId } });
    await this.db.license_keys.updateMany({ where: { id: license_key_id, activation_count: { gt: 0 } }, data: { activation_count: { decrement: 1 } } });
  }

  /** Every activation checks the day itself; this keeps the list honest and closes what ran out. */
  async expire(now = new Date()): Promise<number> {
    const due = await this.db.license_keys.findMany({ where: { status: { in: ["issued", "active"] }, valid_until: { lte: now } }, select: { id: true } });
    await eachOf(due, new Logger("license-keys"), (k) => k.id, ({ id }) => this.setStatus(id, "expired", { reason: "valid_until" }));
    return due.length;
  }
}
