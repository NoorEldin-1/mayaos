import { Injectable } from "@nestjs/common";
import { type orders, Prisma } from "@prisma/client";
import { Db } from "../common/db";
import { ApiError, cut, found, invalid, literal, pageOf, paginated, parse } from "../common/http";
import { OrderDealService } from "./crm/order-deal.service";
import { Events } from "./events";
import { Resource, resource, unlink } from "./resources";
import { Actor, hasRole } from "./support";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const table = (db: unknown, model: string) => (db as Record<string, any>)[model]; // eslint-disable-line @typescript-eslint/no-explicit-any

const SWITCHES = ["active", "published", "replied"];
const NUMBERED = ["orders", "finance_invoices", "support_tickets", "sales_quotes", "purchase_orders"];
/** A plain null is not a value a JSON column takes. */
const JSON_COLUMNS = ["review", "items"];
const writable = (values: Row): Row => {
  for (const c of JSON_COLUMNS) if (values[c] === null) values[c] = Prisma.DbNull;
  return values;
};

const within = (r: Resource, me: Actor): Row => ({ organization_id: me.org.id, ...(r.soft ? { deleted_at: null } : {}) });

/** "LEAD-000012", or only its digits. */
const leadNumber = (model: string, q: string): object[] => {
  const digits = model === "crm_contacts" && /^(?:lead-?)?0*(\d{1,9})$/i.exec(q)?.[1];
  return digits ? [{ lead_number: Number(digits) }] : [];
};

/** Listing, reading and changing the rows of every business section, always inside one workspace. */
@Injectable()
export class RecordsService {
  constructor(private readonly db: Db, private readonly events: Events, private readonly orderDeals: OrderDealService) {}

  async list(name: string, me: Actor, query: Record<string, unknown> = {}) {
    const r = this.open(name, me, "read");
    const where: Row = { ...within(r, me), ...r.scope };
    for (const f of r.filters ?? []) {
      const value = query[f];
      if (typeof value !== "string" || !value) continue;
      if (!SWITCHES.includes(f)) where[f] = value;
      else if (["true", "false"].includes(value)) where[f] = value === "true";
    }
    // The name this kind had before there were digital products.
    if (name === "products" && where.kind === "product") where.kind = "physical";
    for (const [part, rows] of Object.entries(r.parts ?? {})) if (query[part] === "true") Object.assign(where, rows);
    if (name === "tickets" && typeof query.tag === "string" && query.tag) where.tags = { array_contains: [cut(query.tag, 40)] };
    const q = typeof query.q === "string" ? cut(query.q.trim(), 100) : "";
    if (q) where.OR = [...r.search.map((f) => ({ [f]: { contains: literal(q), mode: "insensitive" } })), ...(NUMBERED.includes(r.model) && /^\d{1,9}$/.test(q) ? [{ number: Number(q) }] : []), ...leadNumber(r.model, q)];
    // Pickers and boards ask for everything at once.
    const size = query.all ? 500 : 50;
    const page = pageOf(query.page);
    const [rows, total] = await Promise.all([
      table(this.db, r.model).findMany({ where, orderBy: (typeof query.order === "string" && r.orders && Object.hasOwn(r.orders, query.order) ? r.orders[query.order] : r.order) ?? [{ created_at: "desc" }], skip: (page - 1) * size, take: size }),
      table(this.db, r.model).count({ where }),
    ]);
    return paginated((rows as Row[]).map((row) => shown(row, r, me)), page, size, total);
  }

  async get(name: string, id: string, me: Actor): Promise<Row> {
    const r = this.open(name, me, "read");
    return shown(await this.own(r, id, me), r, me);
  }

  async create(name: string, input: unknown, me: Actor, extra: Row = {}): Promise<Row> {
    const r = this.open(name, me, "write", "create");
    const data = parse(r.schema, input) as Row;
    await this.checkRefs(r, data, me);
    const row = await this.db.$transaction(async (tx) => {
      const values = { ...(r.before ? await r.before(tx, data, null, me) : data), ...extra };
      return table(tx, r.model).create({ data: { ...writable(values), organization_id: me.org.id } });
    });
    await this.done("created", name, r, row, null, me);
    return shown(row, r, me);
  }

  async update(name: string, id: string, input: unknown, me: Actor): Promise<Row> {
    const r = this.open(name, me, "write", "update");
    const data = parse(r.schema.partial(), input) as Row;
    await this.checkRefs(r, data, me);
    const [row, old] = await this.db.$transaction(async (tx) => {
      const before = found(await table(tx, r.model).findFirst({ where: { id, ...within(r, me) } })) as Row;
      const values = writable(r.before ? await r.before(tx, data, before, me) : data);
      return [await table(tx, r.model).update({ where: { id }, data: values }), before] as [Row, Row];
    });
    await this.done("updated", name, r, row, old, me);
    return shown(row, r, me);
  }

  async remove(name: string, id: string, me: Actor): Promise<void> {
    const r = this.open(name, me, "write", "delete");
    const row = await this.own(r, id, me);
    await r.beforeDelete?.(row, this.db);
    await this.db.$transaction(async (tx) => {
      if (r.retire) return r.retire(tx, row);
      await unlink(tx, r.links ?? [], me.org.id, id);
      await table(tx, r.model).delete({ where: { id } });
    });
    await this.done("deleted", name, r, row, row, me);
  }

  /** The row itself, for actions that need every column. */
  async own(r: Resource, id: string, me: Actor): Promise<Row> {
    return found(await table(this.db, r.model).findFirst({ where: { id, ...within(r, me) } }));
  }

  private open(name: string, me: Actor, kind: "read" | "write", step?: "create" | "update" | "delete"): Resource {
    const r = resource(name);
    if (!hasRole(me.role, r.read) || (kind === "write" && !hasRole(me.role, r.write))) throw new ApiError(403, "Insufficient permissions.");
    if (step && r.closed?.includes(step)) throw new ApiError(405, "This cannot be done here.");
    return r;
  }

  private async checkRefs(r: Resource, data: Row, me: Actor): Promise<void> {
    for (const [field, model] of Object.entries(r.refs ?? {})) {
      if (!data[field]) continue;
      const count = model === "member"
        ? await this.db.user_organizations.count({ where: { organization_id: me.org.id, user_id: data[field], disabled: false } })
        : await table(this.db, model).count({ where: { id: data[field], organization_id: me.org.id } });
      if (!count) throw invalid({ [field]: "The selected item does not exist." });
    }
  }

  private async done(action: string, name: string, r: Resource, row: Row, old: Row | null, me: Actor): Promise<void> {
    const label = row[r.label];
    await this.events.record(me.org.id, me.user.id, action, name, row.id, label === null || label === undefined ? null : r.label === "number" ? `#${label}` : String(label));
    if (action !== "deleted") await r.after?.(this.events, row, old, me);
    if (name !== "orders") return;
    if (action === "deleted") await this.orderDeals.forget(row as orders);
    else await this.orderDeals.project(me.org.id, row.id);
  }
}

const shown = ({ token_hash: _, ...row }: Row, r: Resource, me: Actor): Row => {
  if (r.private && !hasRole(me.role, "ADMIN")) for (const column of r.private) delete row[column];
  return row;
};
