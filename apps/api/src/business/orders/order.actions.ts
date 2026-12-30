import { Injectable, type OnModuleInit } from "@nestjs/common";
import { z } from "zod";
import { ActionRegistry, defineAction } from "../actions/registry";
import { flag, id, wire, words } from "../catalog/core";
import { ADVANCE, ASSIGN, CLAIM, FulfilmentService, GRANTS, JOB, PARCELS, SCAN } from "./fulfilment.service";
import { CREATE, LIST, OrdersService, PAYMENT, SET_LINES, UPDATE } from "./orders.service";

/** Everything that can be done with an order, for the screens, the assistant and the automations alike. */
@Injectable()
export class OrderActions implements OnModuleInit {
  constructor(private readonly registry: ActionRegistry, private readonly orders: OrdersService, private readonly floor: FulfilmentService) {}

  onModuleInit(): void {
    const base = { engine: "Orders", module: "products", role: "USER" } as const;
    const read = { ...base, risk: "safe", via: ["http", "agent", "flow", "api", "job"], reads: true } as const;
    const write = { ...base, risk: "risky", via: ["http", "agent", "flow", "api"] } as const;
    const admin = { ...base, role: "ADMIN", risk: "critical", via: ["http"] } as const;
    this.registry.register([
      defineAction({ ...read, name: "order.list", input: z.object(LIST), run: (ctx, input) => this.orders.list(ctx.organizationId, input) }),
      defineAction({ ...read, name: "order.get", input: z.object({ id }), run: (ctx, input) => this.orders.get(ctx.organizationId, input.id) }),
      defineAction({ ...write, name: "order.create", input: wire(CREATE), run: (ctx, input) => this.orders.create(ctx, input) }),
      defineAction({ ...write, name: "order.update", input: wire(UPDATE), run: (ctx, input) => this.orders.update(ctx, input) }),
      defineAction({ ...write, name: "order.setLines", input: wire(SET_LINES), run: (ctx, input) => this.orders.setLines(ctx, input) }),
      defineAction({ ...write, name: "order.cancel", input: z.object({ id: id.nullish(), reason: words(2000) }), run: (ctx, input) => this.orders.cancel(ctx, input) }),
      defineAction({ ...write, name: "order.setPayment", input: z.object(PAYMENT), run: (ctx, input) => this.orders.setPayment(ctx, input) }),
      defineAction({ ...write, name: "order.createInvoice", input: z.object({ id: id.nullish(), send: flag }), run: (ctx, input) => this.orders.createInvoice(ctx, input) }),
      defineAction({ ...write, name: "order.advance", input: z.object(ADVANCE), run: (ctx, input) => this.floor.advance(ctx, input) }),
      defineAction({ ...write, name: "order.setParcels", input: z.object(PARCELS), run: (ctx, input) => this.floor.setParcels(ctx, input) }),
      defineAction({ ...read, name: "order.labels", via: ["http"], input: z.object({ id }), run: (ctx, input) => this.floor.labels(ctx.organizationId, input.id) }),
      defineAction({ ...read, name: "procedure.queue", input: z.object({}), run: (ctx) => this.floor.queue(ctx) }),
      defineAction({ ...write, name: "procedure.claim", input: z.object(CLAIM), run: (ctx, input) => this.floor.claim(ctx, input) }),
      defineAction({ ...write, name: "procedure.release", input: z.object(CLAIM), run: (ctx, input) => this.floor.release(ctx, input) }),
      defineAction({ ...write, name: "procedure.scan", via: ["http"], input: z.object(SCAN), run: (ctx, input) => this.floor.scan(ctx, input) }),
      defineAction({ ...write, name: "procedure.assign", input: z.object(ASSIGN), run: (ctx, input) => this.floor.assign(ctx, input) }),
      defineAction({ ...write, name: "procedure.advanceJob", input: z.object(JOB), run: (ctx, input) => this.floor.advanceJob(ctx, input) }),
      defineAction({ ...admin, name: "procedure.grants", reads: true, input: z.object({}), run: (ctx) => this.floor.grants(ctx.organizationId) }),
      defineAction({ ...admin, name: "procedure.setGrants", input: z.object(GRANTS), run: (ctx, input) => this.floor.setGrants(ctx, input) }),
    ]);
  }
}
