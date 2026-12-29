import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { Db } from "../../common/db";
import { ActionRegistry, defineAction } from "../actions/registry";
import { by, flag, id, missing, page, state, taxonomyFilter, type Tx, whole, wire, words, wrong } from "./core";
import { writeFields } from "./fields";
import { presentOne } from "./present";
import { COMMON, common, listed, liveProduct } from "./products";
import { breakdown, filing, setTags } from "./taxonomy";
import { refuseInUse } from "./usage";

export const SERVICE_TYPES = ["time", "task", "instore", "onsite"] as const;
type Type = (typeof SERVICE_TYPES)[number];
/** It follows from the type, so nobody can say a visit to the shop is online. */
export const catOf = (type: string): "online" | "offline" => (type === "time" || type === "task" ? "online" : "offline");

export const SERVICE = {
  ...COMMON, type: z.enum(SERVICE_TYPES).nullish(), employeeId: id.nullish(), durationMin: whole.min(0).max(1e5).nullish(), maxAttendees: whole.min(0).max(1e5).nullish(), platform: words(50),
  taskType: words(255), location: words(500), availableTime: words(255), clientLocationRequired: flag,
};
export type ServiceInput = z.output<z.ZodObject<typeof SERVICE>>;

const NOTHING: Record<string, unknown> = { employee_id: null, duration_min: null, max_attendees: null, platform: null, task_type: null, service_location: null, available_time: null, client_location_required: false };
/** Everything that belongs to one type is written again, so nothing of the old type stays behind. */
async function columns(tx: Tx, org: string, type: Type, data: ServiceInput): Promise<Record<string, unknown>> {
  const need = type === "time" ? (data.durationMin ?? 0) < 1 && "durationMin" : type === "task" ? !data.taskType && "taskType" : type === "instore" && !data.location && "location";
  if (need) throw wrong(`${need} is required for this type of service.`, { field: need });
  if (type === "time" && data.employeeId && !(await tx.hr_employees.count({ where: { id: data.employeeId, organization_id: org } }))) throw missing("This employee no longer exists.");
  return {
    ...common(data), service_type: type, service_cat: catOf(type), ...NOTHING,
    ...(type === "time" ? { employee_id: data.employeeId ?? null, duration_min: data.durationMin, max_attendees: data.maxAttendees || 1, platform: data.platform ?? "google_meet" }
      : type === "task" ? { task_type: data.taskType }
      : type === "instore" ? { service_location: data.location, available_time: data.availableTime ?? "" }
      : { client_location_required: Boolean(data.clientLocationRequired) }),
  };
}

export async function createService(tx: Tx, who: ReturnType<typeof by>, data: ServiceInput): Promise<string> {
  if (!data.name) throw wrong("A name is required.", { field: "name" });
  const filed = await filing(tx, who.org, data);
  const row = await tx.products.create({ data: { ...(await columns(tx, who.org, data.type ?? "task", data)), name: data.name, kind: "service", organization_id: who.org, category_id: filed.category, created_by: who.id } });
  await writeFields(tx, who.org, "service", row.id, data.customFields);
  await setTags(tx, who.org, row.id, filed.tags);
  return row.id;
}

export function registerServices(registry: ActionRegistry, db: Db): void {
  const base = { engine: "Catalog", module: "products", role: "USER" } as const;
  const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
  const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
  const one = async (org: string, service: string) => ({ service: await presentOne(db, org, service) });

  registry.register([
    defineAction({
      ...read, name: "service.list", input: z.object({ ...page, ...taxonomyFilter, cat: z.enum(["online", "offline"]).nullish(), type: z.enum(SERVICE_TYPES).nullish(), status: state.nullish() }),
      run: async ({ organizationId: org }, input) => {
        const where = [Prisma.sql`p.kind = 'service'`];
        if (input.cat) where.push(Prisma.sql`p.service_cat = ${input.cat}`);
        if (input.type) where.push(Prisma.sql`p.service_type = ${input.type}`);
        if (input.status) where.push(Prisma.sql`p.active = ${input.status === "active"}`);
        const live = { organization_id: org, kind: "service", deleted_at: null };
        const [list, total, online, active, byCategory] = await Promise.all([
          listed(db, org, where, input, ["service"], [Prisma.sql`p.name`, Prisma.sql`p.description`]),
          db.products.count({ where: live }), db.products.count({ where: { ...live, service_cat: "online" } }), db.products.count({ where: { ...live, active: true } }), breakdown(db, org, true),
        ]);
        return { ...list, kpis: { totalServices: total, onlineCount: online, offlineCount: total - online, activeCount: active, byCategory } };
      },
    }),
    defineAction({ ...read, name: "service.get", input: z.object({ id }), run: async (ctx, input) => one(ctx.organizationId, (await liveProduct(db, ctx.organizationId, input.id, "service")).id) }),
    defineAction({ ...write, name: "service.create", input: wire(SERVICE), run: async (ctx, input) => one(ctx.organizationId, await db.$transaction((tx) => createService(tx, by(ctx), input))) }),
    defineAction({
      ...write, name: "service.update", input: wire({ ...SERVICE, id }),
      run: async ({ organizationId: org }, input) => {
        const old = await liveProduct(db, org, input.id, "service");
        await db.$transaction(async (tx) => {
          const filed = await filing(tx, org, input);
          await tx.products.update({ where: { id: old.id }, data: { ...(await columns(tx, org, input.type ?? ((old.service_type ?? "task") as Type), input)), ...(filed.category === undefined ? {} : { category_id: filed.category }) } });
          await writeFields(tx, org, "service", old.id, input.customFields);
          await setTags(tx, org, old.id, filed.tags);
        });
        return one(org, old.id);
      },
    }),
    defineAction({
      ...write, name: "service.delete", risk: "critical", input: z.object({ id }),
      run: async ({ organizationId: org }, input) => {
        const row = await liveProduct(db, org, input.id, "service");
        await db.$transaction(async (tx) => {
          await refuseInUse(tx, org, "product_id", row.id);
          await tx.products.update({ where: { id: row.id }, data: { deleted_at: new Date() } });
        });
        return { id: row.id, name: row.name };
      },
    }),
    defineAction({
      ...write, name: "service.setStatus", input: z.object({ id, status: state }),
      run: async ({ organizationId: org }, input) => {
        const row = await liveProduct(db, org, input.id, "service");
        await db.products.update({ where: { id: row.id }, data: { active: input.status === "active" } });
        return one(org, row.id);
      },
    }),
  ]);
}
