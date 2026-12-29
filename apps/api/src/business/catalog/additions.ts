import { type catalog_additions, Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { literal } from "../../common/http";
import { ActionRegistry, defineAction } from "../actions/registry";
import { additionKey } from "./addition-text";
import { flag, id, localised, missing, money, state, type Tx, whole, wire, words, wrong } from "./core";
import { HARD_MAX_QTY, presentAddition, presentOffer } from "./present";
import { nameOf } from "./taxonomy";
import { refuseInUse } from "./usage";

const LINKS = ["product", "variant", "service"] as const;

const ADDITION = {
  name: words(200), kind: z.enum(["goods", "service", "customisation"]).nullish(), description: words(1000), defaultPrice: money.nullish(), scalesWithParent: flag, createsJob: flag,
  capture: z.enum(["none", "text"]).nullish(), captureLabel: localised, captureOptional: flag, captureMax: whole.min(1).max(2000).nullish(), maxQty: whole.min(1).max(HARD_MAX_QTY).nullish(), linkType: z.enum(LINKS).nullish(), linkId: id.nullish(),
};
type AdditionInput = Partial<z.output<z.ZodObject<typeof ADDITION>>>;
const taken = () => wrong("An add-on with that name already exists.", { field: "name" });
const json = (v: unknown) => (v ? (v as Prisma.InputJsonObject) : Prisma.DbNull);

/** The product an offer hangs from. A variation is offered what its product is offered. */
export async function hostOf(tx: Tx, org: string, refType: string, refId: string | null | undefined): Promise<string | null> {
  if (!refId) return null;
  if (refType === "variant") return (await tx.product_variants.findFirst({ where: { id: refId, organization_id: org, deleted_at: null } }))?.product_id ?? null;
  return (await tx.products.findFirst({ where: { id: refId, organization_id: org, deleted_at: null, kind: refType === "service" ? "service" : { not: "service" } } }))?.id ?? null;
}

/** Everything offered with one product, at its price there. Nothing outside this list can be sold with it. */
export async function offersOn(tx: Tx, org: string, product: string) {
  const pairs = await tx.catalog_product_additions.findMany({ where: { organization_id: org, product_id: product }, orderBy: [{ sort_order: "asc" }, { created_at: "asc" }] });
  const additions = new Map((await tx.catalog_additions.findMany({ where: { id: { in: pairs.map((p) => p.addition_id) }, active: true, deleted_at: null } })).map((a) => [a.id, a]));
  return pairs.flatMap((pair) => (additions.has(pair.addition_id) ? [{ pair, addition: additions.get(pair.addition_id)! }] : []));
}

async function columns(tx: Tx, org: string, data: AdditionInput, old: catalog_additions | null) {
  const capture = data.capture ?? old?.capture ?? "none";
  const out: Record<string, unknown> = {
    kind: data.kind ?? old?.kind ?? "goods", capture, default_price: data.defaultPrice ?? old?.default_price ?? 0, scales_with_parent: data.scalesWithParent ?? old?.scales_with_parent ?? true,
    // A job for each add-on would wait for somebody and hold up its order, so it has to be asked for.
    creates_job: data.createsJob ?? old?.creates_job ?? false, capture_max: data.captureMax ?? old?.capture_max ?? 120,
    capture_optional: capture === "text" && (data.captureOptional ?? old?.capture_optional ?? false),
  };
  if (data.description !== undefined) out.description = data.description;
  if (data.captureLabel !== undefined) out.capture_label = json(data.captureLabel && nameOf(data.captureLabel));
  if (data.maxQty !== undefined) out.max_qty = data.maxQty;
  if (data.linkType !== undefined) {
    const found = data.linkType && data.linkId
      ? data.linkType === "variant" ? await tx.product_variants.count({ where: { id: data.linkId, organization_id: org, deleted_at: null } }) : await tx.products.count({ where: { id: data.linkId, organization_id: org, deleted_at: null, kind: data.linkType === "service" ? "service" : { not: "service" } } })
      : 0;
    Object.assign(out, found ? { link_type: data.linkType, link_id: data.linkId } : { link_type: null, link_id: null });
  }
  return out;
}

export function registerAdditions(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Catalog", module: "products", role: "USER" } as const;
  const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  // Making one and offering it happens while a product is set up; changing the word every product shows does not.
  const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
  const admin = { ...base, role: "ADMIN", risk: "critical", via: ["http"] } as const;

  const live = async (tx: Tx, org: string, addition: string | null | undefined): Promise<catalog_additions> => {
    const row = addition ? await tx.catalog_additions.findFirst({ where: { id: addition, organization_id: org, deleted_at: null } }) : null;
    if (!row) throw missing("That add-on no longer exists.");
    return row;
  };
  const uses = async (org: string): Promise<Map<string, number>> => new Map((await db.catalog_product_additions.groupBy({ by: ["addition_id"], where: { organization_id: org }, _count: true })).map((r) => [r.addition_id, r._count]));
  const shown = async (org: string, addition: string) => ({ addition: presentAddition(await live(db, org, addition), (await uses(org)).get(addition)) });
  /** Two people adding the same name at once end up with one. */
  const named = async (tx: Tx, org: string, name: string, except?: string): Promise<string> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`additions:${org}`}))`;
    const name_key = additionKey(name);
    if (await tx.catalog_additions.count({ where: { organization_id: org, name_key, deleted_at: null, ...(except ? { id: { not: except } } : {}) } })) throw taken();
    return name_key;
  };
  const offers = async (org: string, input: { refType?: string | null; refId?: string | null }) => {
    const host = await hostOf(db, org, input.refType ?? "product", input.refId);
    if (!host) throw missing();
    return { refType: input.refType ?? "product", refId: input.refId, items: (await offersOn(db, org, host)).map(({ pair, addition }) => presentOffer(pair, addition)) };
  };

  registry.register([
    defineAction({
      ...read, name: "addition.list", input: z.object({ q: words(200), status: state.nullish() }),
      run: async ({ organizationId: org }, input) => {
        const rows = await db.catalog_additions.findMany({ where: { organization_id: org, deleted_at: null, ...(input.status ? { active: input.status === "active" } : {}), ...(input.q ? { name_key: { contains: literal(additionKey(input.q)) } } : {}) }, orderBy: { name_key: "asc" } });
        const counts = await uses(org);
        return { items: rows.map((a) => presentAddition(a, counts.get(a.id))) };
      },
    }),
    defineAction({ ...read, name: "addition.get", input: z.object({ id }), run: (ctx, input) => shown(ctx.organizationId, input.id) }),
    defineAction({
      ...write, name: "addition.create", input: wire(ADDITION),
      run: async (ctx, input) => {
        const org = ctx.organizationId;
        if (!input.name) throw wrong("Give the add-on a name.", { field: "name" });
        const row = await db.$transaction(async (tx) => tx.catalog_additions.create({ data: { ...(await columns(tx, org, input, null)), organization_id: org, name: input.name!, name_key: await named(tx, org, input.name!), source: "manual", created_by: ctx.me?.user.id } }));
        return shown(org, row.id);
      },
    }),
    defineAction({
      ...admin, name: "addition.update", input: wire({ ...ADDITION, id }),
      run: async ({ organizationId: org }, input) => {
        const old = await live(db, org, input.id);
        if (input.name === null) throw wrong("Give the add-on a name.", { field: "name" });
        await db.$transaction(async (tx) => tx.catalog_additions.update({ where: { id: old.id }, data: { ...(await columns(tx, org, input, old)), ...(input.name ? { name: input.name, name_key: await named(tx, org, input.name, old.id) } : {}) } }));
        return shown(org, old.id);
      },
    }),
    defineAction({
      // Where it was offered is kept, so switching it on again brings all of it back.
      ...write, name: "addition.setStatus", input: z.object({ id, status: state }),
      run: async ({ organizationId: org }, input) => {
        await db.catalog_additions.update({ where: { id: (await live(db, org, input.id)).id }, data: { active: input.status === "active" } });
        return shown(org, input.id);
      },
    }),
    defineAction({
      ...admin, name: "addition.delete", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await live(db, org, input.id);
        await db.$transaction(async (tx) => {
          await refuseInUse(tx, org, "addition_id", row.id);
          await tx.catalog_product_additions.deleteMany({ where: { addition_id: row.id } });
          await tx.catalog_additions.update({ where: { id: row.id }, data: { deleted_at: new Date() } });
        });
        return { id: row.id, name: row.name };
      },
    }),
    defineAction({
      ...admin, name: "addition.restore", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await db.catalog_additions.findFirst({ where: { id: input.id, organization_id: org } });
        if (!row) throw missing("That add-on no longer exists.");
        await db.$transaction(async (tx) => {
          await named(tx, org, row.name, row.id);
          await tx.catalog_additions.update({ where: { id: row.id }, data: { deleted_at: null } });
        });
        return shown(org, row.id);
      },
    }),
    defineAction({
      ...admin, name: "addition.merge", input: z.object({ fromId: id, intoId: id }),
      run: async ({ organizationId: org }, input) => {
        const [from, into] = [await live(db, org, input.fromId), await live(db, org, input.intoId)];
        if (from.id === into.id) throw wrong("Pick two different add-ons.");
        const movedCount = await db.$transaction(async (tx) => {
          const moved = await tx.catalog_product_additions.count({ where: { addition_id: from.id } });
          // A product that offered both keeps the offer, and the price, of the one that stays.
          const both = await tx.catalog_product_additions.findMany({ where: { addition_id: into.id }, select: { product_id: true } });
          await tx.catalog_product_additions.deleteMany({ where: { addition_id: from.id, product_id: { in: both.map((b) => b.product_id) } } });
          await tx.catalog_product_additions.updateMany({ where: { addition_id: from.id }, data: { addition_id: into.id } });
          await tx.catalog_additions.update({ where: { id: from.id }, data: { deleted_at: new Date() } });
          return moved;
        });
        return { ...(await shown(org, into.id)), movedCount };
      },
    }),
    defineAction({ ...read, name: "addition.forItem", input: z.object({ refType: z.enum(LINKS).nullish(), refId: id }), run: (ctx, input) => offers(ctx.organizationId, input) }),
    defineAction({
      // The screen shows them all, so what is missing from the list was taken off it.
      ...write, name: "addition.setForItem",
      input: wire({ refType: z.enum(LINKS).nullish(), refId: id, additions: z.array(z.object({ additionId: id.nullish(), price: money.nullish(), required: flag, maxQty: whole.min(1).max(HARD_MAX_QTY).nullish() })).max(200).nullish() }),
      run: async ({ organizationId: org }, input) => {
        const host = await hostOf(db, org, input.refType ?? "product", input.refId);
        if (!host) throw missing();
        const rows: Prisma.catalog_product_additionsCreateManyInput[] = [];
        for (const [index, item] of (input.additions ?? []).entries()) {
          const addition = await db.catalog_additions.findFirst({ where: { id: item.additionId ?? "", organization_id: org, deleted_at: null } });
          if (!addition) throw missing("That add-on no longer exists.");
          if (rows.some((r) => r.addition_id === addition.id)) throw wrong("That add-on is listed twice.", { index });
          const linked = addition.link_type === "variant" ? (await db.product_variants.findFirst({ where: { id: addition.link_id ?? "" } }))?.product_id : addition.link_id;
          if (linked === host) throw wrong("A product cannot be an add-on of itself.", { index });
          rows.push({ organization_id: org, addition_id: addition.id, product_id: host, price: item.price, required: Boolean(item.required), max_qty: item.maxQty, sort_order: index });
        }
        await db.$transaction([db.catalog_product_additions.deleteMany({ where: { product_id: host } }), db.catalog_product_additions.createMany({ data: rows })]);
        return offers(org, input);
      },
    }),
  ]);
}
