import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { Db } from "../../common/db";
import { type ActionContext, ActionRegistry, defineAction, refuse } from "../actions/registry";
import { hasRole } from "../support";
import { CustomersService, LIFECYCLES } from "./customers.service";
import { PartyService } from "./party.service";

const id = z.string().min(1).max(64);
/** Left out: stays as it is. Sent empty: cleared. */
const cleared = (max: number) => z.string().max(max).nullish().transform((v) => (v === undefined ? undefined : v?.trim() || null));
const email = cleared(255).refine((v) => !v || z.email().safeParse(v).success, "The email field must be a valid email address.");
const name = z.string("A customer needs a name.").trim().min(1, "A customer needs a name.").max(255);
const money = (ctx: ActionContext): boolean => ctx.via === "job" || (ctx.me !== null && hasRole(ctx.me.role, "ADMIN"));

@Injectable()
export class CustomerActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly db: Db, private readonly customers: CustomersService, private readonly party: PartyService) {}

  onModuleInit(): void {
    const base = { engine: "Sales", module: "sales" } as const;
    const read = { ...base, role: "USER", risk: "safe", via: ["http", "agent", "flow", "api"], reads: true } as const;
    const write = { ...base, role: "USER", risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    // Both say something about money or cannot be undone, so a person does them.
    const admin = { ...base, role: "ADMIN", risk: "critical", via: ["http"] } as const;
    this.registry.register([
      defineAction({
        ...read, name: "list_customers",
        input: z.object({ q: z.string().max(255).nullish(), lifecycle: z.enum(LIFECYCLES).nullish(), page: z.coerce.number().int().min(1).max(1e6).default(1), per_page: z.coerce.number().int().default(25).transform((n) => Math.min(100, Math.max(1, n))) }),
        run: (ctx, input) => this.customers.list(ctx.organizationId, input, money(ctx)),
      }),
      defineAction({ ...read, name: "get_customer_detail", input: z.object({ customer_id: id }), run: (ctx, input) => this.customers.detail(ctx.organizationId, input.customer_id, money(ctx)) }),
      defineAction({
        ...read, name: "find_customer",
        input: z.object({ q: z.string().max(255).optional(), query: z.string().max(255).optional(), name: z.string().max(255).optional() }),
        run: async (ctx, input) => {
          const q = (input.q ?? input.query ?? input.name ?? "").trim();
          if (!q) throw refuse("VALIDATION", "A search term is required.");
          const rows = await this.db.crm_contacts.findMany({ where: this.customers.matching(ctx.organizationId, q), orderBy: [{ created_at: "desc" }, { id: "desc" }], take: 10 });
          return { count: rows.length, customers: rows.map((c) => ({ customer_id: c.id, name: c.name, email: c.email, phone: c.phone, tier: c.customer_tier })) };
        },
      }),
      defineAction({
        ...write, name: "create_customer",
        input: z.object({ name, email, phone: cleared(50) }),
        run: async (ctx, input) => {
          // Typing somebody who is already here opens their file instead of making a second one, and says so.
          const { contact, matched } = (await this.party.resolveOrCreate(ctx.organizationId, input))!;
          return { id: contact.id, customer: this.customers.row(contact, money(ctx)), matched };
        },
      }),
      defineAction({
        ...write, name: "update_customer",
        input: z.object({ customer_id: id, name: name.optional(), email, phone: cleared(50), preferred_channel: cleared(50), timezone: cleared(64) }),
        run: async (ctx, { customer_id, ...data }) => {
          await this.customers.one(ctx.organizationId, customer_id);
          const contact = await this.db.crm_contacts.update({ where: { id: customer_id }, data });
          return { id: contact.id, customer: this.customers.row(contact, money(ctx)) };
        },
      }),
      defineAction({
        // Cash in an envelope is a payment nobody recorded: this is how an admin says so.
        ...admin, name: "set_customer_lifecycle",
        input: z.object({ customer_id: id, lifecycle: z.enum(LIFECYCLES, "Unknown lifecycle.") }),
        run: async (ctx, input) => {
          await this.customers.one(ctx.organizationId, input.customer_id);
          const contact = await this.db.crm_contacts.update({ where: { id: input.customer_id }, data: { lifecycle: input.lifecycle } });
          return { id: contact.id, customer: this.customers.row(contact, true) };
        },
      }),
      defineAction({
        ...admin, name: "merge_customers",
        input: z.object({ customer_id: id, merge_id: id }),
        run: async (ctx, input) => {
          const { contact, moved } = await this.customers.merge(ctx.organizationId, input.customer_id, input.merge_id);
          return { id: contact.id, customer: this.customers.row(contact, true), moved };
        },
      }),
    ]);
  }
}
