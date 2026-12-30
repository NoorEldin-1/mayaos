import { Prisma } from "@prisma/client";
import { z } from "zod";
import { ActionRegistry } from "../src/business/actions/registry";
import { RESOURCES } from "../src/business/resources";
import { doorsOf } from "./doors-kit";
import { fake, type Harness, startApp } from "./harness";

/** How much a big workspace has: 5000 products, 10000 messages, 2000 orders. */
const BIG = 1000;
const SMALL = 2;

describe("A big workspace", () => {
  let h: Harness;
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  async function fill(org: string, size: number): Promise<void> {
    const rows = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
    const at = (name: string, i: number) => `${org}-${name}-${i}`;
    const ago = (i: number) => new Date(Date.now() - i * 600_000);
    const organization_id = org;
    const card = at("card", 0);
    await h.db.integrations.create({ data: { id: card, organization_id, name: "Page", identifier: "facebook", provider_identifier: card, access_token: "t" } });
    await h.db.crm_contacts.createMany({ data: rows(size * 2, (i) => ({ id: at("contact", i), organization_id, name: `Customer ${i}`, email: `c${i}@example.com`, status: i % 2 ? "customer" : "lead" })) });
    await h.db.products.createMany({ data: rows(size * 5, (i) => ({ id: at("product", i), organization_id, name: `Product ${i}`, sku: `SKU-${i}`, price: 10 + (i % 90), cost: 5 })) });
    const warehouse_id = (await h.db.warehouses.create({ data: { organization_id, name: "Main" } })).id;
    await h.db.inventory.createMany({ data: rows(size * 5, (i) => ({ organization_id, product_id: at("product", i), warehouse_id, quantity: i % 40, reorder_point: 5 })) });
    await h.db.orders.createMany({ data: rows(size * 2, (i) => ({ id: at("order", i), organization_id, order_number: `SO-${i}`, contact_id: at("contact", i % (size * 2)), customer_name: `Customer ${i}`, total: 100, subtotal: 100, status: ["new", "confirmed", "delivered"][i % 3], placed_at: ago(i) })) });
    await h.db.order_lines.createMany({ data: rows(size * 4, (i) => ({ organization_id, order_id: at("order", i >> 1), item_type: "product", line_kind: "goods", product_id: at("product", i), name: `Product ${i}`, unit_price: 50, qty: 1, net: 50, gross: 50 })) });
    await h.db.conversations.createMany({ data: rows(size, (i) => ({ id: at("chat", i), organization_id, integration_id: card, channel: "messenger", contact_id: `p${i}`, contact_name: `Customer ${i}`, last_message_at: ago(i), last_message_preview: "hello" })) });
    await h.db.messages.createMany({ data: rows(size * 10, (i) => ({ conversation_id: at("chat", i % size), organization_id, direction: i % 3 ? "in" : "out", body: `Message ${i} about the order`, created_at: ago(i) })) });
    await h.db.crm_deals.createMany({ data: rows(size, (i) => ({ organization_id, title: `Deal ${i}`, contact_id: at("contact", i), value: 500 })) });
    await h.db.finance_invoices.createMany({ data: rows(size, (i) => ({ organization_id, number: i + 1, contact_id: at("contact", i), customer_name: `Customer ${i}`, items: [{ description: "Work", quantity: 1, price: 100 }], currency: "USD", total: 100, status: i % 2 ? "sent" : "paid", issued_on: ago(i), due_on: ago(i) })) as Prisma.finance_invoicesCreateManyInput[] });
    await h.db.support_tickets.createMany({ data: rows(size, (i) => ({ organization_id, number: i + 1, subject: `Ticket ${i}`, contact_id: at("contact", i), status: i % 2 ? "open" : "solved" })) });
    await h.db.work_tasks.createMany({ data: rows(size, (i) => ({ organization_id, title: `Task ${i}`, due_at: ago(i), status: i % 2 ? "todo" : "done" })) });
  }

  it("answers every list in under a second, and never asks the database once for each row", async () => {
    fake(() => ({ data: {} }));
    const few = await h.signedIn("small@example.com");
    const many = await h.signedIn("big@example.com");
    await fill(few.org.id, SMALL);
    await fill(many.org.id, BIG);
    await h.db.$executeRawUnsafe("ANALYZE");

    let asked = 0;
    const engine = (h.db as unknown as { _engine: Record<"request" | "requestBatch", (...args: unknown[]) => unknown> })._engine;
    for (const name of ["request", "requestBatch"] as const) {
      const real = engine[name].bind(engine);
      jest.spyOn(engine, name).mockImplementation((...args) => (asked++, real(...args)));
    }

    const lists = doorsOf(h).filter((d) => d.method === "get" && !d.open && !d.platform && !d.path.includes(":")).map((d) => [d.path, null] as const);
    const records = Object.keys(RESOURCES).map((r) => [`/api/records/${r}`, null] as const);
    const registry = h.app.get(ActionRegistry);
    const reads = registry.keys().flatMap((key) => {
      const [name, action] = key.split(":");
      const a = registry.get(name, action)!;
      const wants = z.toJSONSchema(a.input, { io: "input", unrepresentable: "any" }) as { required?: string[] };
      return a.reads === true && a.via.includes("http") && !wants.required?.length ? [[`/api/app/${name}/run`, action] as const] : [];
    });

    const time = async (b: typeof few.b, path: string, action: string | null) => {
      asked = 0;
      const from = performance.now();
      const res = await (action ? b.post(path, { action, input: {} }) : b.get(path));
      return { status: res.status, took: performance.now() - from, asked };
    };
    const slow: string[] = [];
    const greedy: string[] = [];
    let answered = 0;
    for (const [path, action] of [...lists, ...records, ...reads]) {
      const name = action ? `${path} ${action}` : path;
      // The first look fills what is remembered for a while; both are measured the same way.
      await time(few.b, path, action);
      const small = await time(few.b, path, action);
      const first = await time(many.b, path, action);
      const big = await time(many.b, path, action);
      if (big.status < 300) answered++;
      if (Math.min(first.took, big.took) > 1000) slow.push(`${name}: ${Math.round(first.took)} ms, then ${Math.round(big.took)} ms`);
      if (big.asked > small.asked + 12) greedy.push(`${name}: ${small.asked} questions for a small workspace, ${big.asked} for a big one`);
    }
    expect(answered).toBeGreaterThan(150);
    expect({ slow, greedy }).toEqual({ slow: [], greedy: [] });
  }, 900_000);
});
