import type { Prisma } from "@prisma/client";
import { AutomationsService } from "../src/business/automations.service";
import { LeadsService } from "../src/business/crm/leads.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { done as run, openOrder, walk } from "./catalog-kit";
import { fake, type Harness, startApp } from "./harness";

const KEYS = ["OPENAI_API_KEY", "SEND_ENABLED", "SEND_ALLOWLIST", "SEND_QUIET_START", "SEND_QUIET_END"];
const day = (n = 0) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("Leads, deals and offers", () => {
  let h: Harness;
  let leads: LeadsService;
  const before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  beforeAll(async () => {
    h = await startApp();
    leads = h.app.get(LeadsService);
  });
  beforeEach(async () => {
    await h.reset();
    for (const key of KEYS) delete process.env[key];
    // The same start and end means there is no night.
    Object.assign(process.env, { OPENAI_API_KEY: "test", SEND_QUIET_START: "0", SEND_QUIET_END: "0" });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    for (const key of KEYS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    await h.app.close();
  });

  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const act = (b: Browser, action: string, input: object = {}) => b.post("/api/app/sales/run", { action, input });
  const done = async (b: Browser, action: string, input: object = {}) => (await act(b, action, input).expect(200)).body;
  const refused = async (b: Browser, action: string, input: object, code: string, status = 422) => {
    const { body } = await act(b, action, input).expect(status);
    expect(body.reason_code).toBe(code);
    return body;
  };
  const add = async (b: Browser, name: string, data: object) => (await b.post(`/api/records/${name}`, data).expect(201)).body;
  const lead = (organization_id: string, data: Partial<Prisma.crm_contactsUncheckedCreateInput> = {}) => h.db.crm_contacts.create({ data: { name: "Tarek", lead_status: "new", organization_id, ...data } });
  const deal = (organization_id: string, data: Partial<Prisma.crm_dealsUncheckedCreateInput> = {}) => h.db.crm_deals.create({ data: { title: "CRM", organization_id, ...data } });
  const proposal = (organization_id: string, data: Partial<Prisma.sales_proposalsUncheckedCreateInput> = {}) => h.db.sales_proposals.create({ data: { title: "CRM", proposal_text: "Our offer", price_suggestion: 5000, line_items: [{ description: "Setup", quantity: 1, unit_price: 5000 }], organization_id, ...data } });
  /** The AI says this, and SendGrid takes every email. */
  const says = (content: unknown) =>
    fake(({ path }) => {
      if (path.includes("sendgrid")) return { status: 202, headers: { "X-Message-Id": "sg1" } };
      if (content === null) return { status: 500, error: { message: "down" } };
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
  const off = (organization_id: string) => h.db.workspace_modules.upsert({ where: { organization_id_module: { organization_id, module: "sales" } }, create: { organization_id, module: "sales", enabled: false }, update: { enabled: false } });
  const kinds = async (contact_id: string) => (await h.db.crm_activities.findMany({ where: { contact_id }, orderBy: { created_at: "asc" } })).map((a) => a.kind);

  describe("a lead", () => {
    it("needs a name and a way to reach them, and gets a number of its own", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      await refused(b, "create_lead", { name: "  ", email: "a@example.com" }, "VALIDATION");
      await refused(b, "create_lead", { name: "Jane" }, "VALIDATION");
      expect(await h.db.crm_contacts.count()).toBe(0);
      const one = await done(b, "create_lead", { name: "Jane Buyer", company: "Nimbus", source: "referral", email: "jane@example.com" });
      const two = await done(b, "create_lead", { name: "Omar", phone: "+20 100 111 2222" });
      expect([one.lead_number, two.lead_number]).toEqual(["LEAD-000001", "LEAD-000002"]);
      expect(await h.db.crm_contacts.findUnique({ where: { id: one.lead_id } })).toMatchObject({ company: "Nimbus", source: "referral", score: 0, lead_status: "new", organization_id: org.id });
      expect(await kinds(one.lead_id)).toEqual(["created"]);
      // Another workspace counts from one, and sees none of these.
      const other = await h.signedIn("other@example.com");
      expect((await done(other.b, "create_lead", { name: "First", email: "f@example.com" })).lead_number).toBe("LEAD-000001");
      await refused(other.b, "get_lead_detail", { lead_id: one.lead_id }, "NOT_FOUND", 404);
    });

    it("is one for each person: asked again it is the same, and a decided one opens again", async () => {
      const { b, org } = await h.signedIn();
      const one = await done(b, "create_lead", { name: "Jane", email: "jane@example.com" });
      const again = await done(b, "create_lead", { name: "Jane B.", email: "JANE@example.com", notes: "Asked for a price" });
      expect(again).toMatchObject({ lead_id: one.lead_id, matched: true });
      expect((await done(b, "get_lead_detail", { lead_id: one.lead_id })).notes).toMatchObject([{ content: "Asked for a price" }]);
      expect(await h.db.crm_contacts.findUnique({ where: { id: one.lead_id } })).toMatchObject({ name: "Jane" });
      await done(b, "update_lead", { lead_id: one.lead_id, status: "lost" });
      await done(b, "create_lead", { name: "Jane", email: "jane@example.com" });
      expect(await h.db.crm_contacts.findMany({ where: { organization_id: org.id } })).toMatchObject([{ lead_status: "new" }]);
    });

    it("changes only what was sent, and writes down each change of status", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      const row = await lead(org.id, { name: "Old", company: "Old Co", industry: "Food", email: "old@example.com" });
      await done(b, "update_lead", { lead_id: row.id, name: "New", company: "New Co", source: "referral" });
      expect(await h.db.crm_contacts.findUnique({ where: { id: row.id } })).toMatchObject({ name: "New", company: "New Co", source: "referral", industry: "Food", email: "old@example.com" });
      await done(b, "update_lead", { lead_id: row.id, industry: "" });
      expect(await h.db.crm_contacts.findUnique({ where: { id: row.id } })).toMatchObject({ industry: null });
      expect(await done(b, "update_lead", { lead_id: row.id, status: "contacted" })).toMatchObject({ lead_status: "contacted" });
      expect((await done(b, "get_lead_detail", { lead_id: row.id })).activities[0]).toMatchObject({ type: "status_changed", description: "Status: new → contacted", user: expect.any(String) });
      await refused(b, "update_lead", { lead_id: row.id, name: "  " }, "VALIDATION");
      await refused(b, "update_lead", { lead_id: row.id, status: "nonsense" }, "invalid_status");
      await refused(b, "update_lead", { lead_id: "nope", name: "X" }, "NOT_FOUND", 404);
    });

    it("becomes a deal once, however often it is asked", async () => {
      const { b, org } = await h.signedIn();
      const row = await lead(org.id, { company: "Acme", notes: "Wants ten seats" });
      const both = await Promise.all([1, 2].map(() => done(b, "convert_lead", { lead_id: row.id, product: "Seats", value: 900 })));
      expect(both[0].deal_id).toBe(both[1].deal_id);
      expect(both.map((r) => r.idempotent).sort()).toEqual([false, true]);
      expect(await h.db.crm_deals.findMany()).toMatchObject([{ title: "Seats", stage: "qualified", contact_id: row.id, source_lead_id: row.id, notes: "Wants ten seats", origin: "manual" }]);
      expect(Number((await h.db.crm_deals.findFirst())!.probability)).toBe(0.4);
      expect(await h.db.crm_contacts.findUnique({ where: { id: row.id } })).toMatchObject({ lead_status: "converted" });
      expect(await kinds(row.id)).toEqual(["converted"]);
    });

    it("keeps notes that are added, changed and deleted", async () => {
      const { b, org } = await h.signedIn();
      const row = await lead(org.id);
      await refused(b, "add_lead_note", { lead_id: row.id, content: " " }, "VALIDATION");
      const { note_id } = await done(b, "add_lead_note", { lead_id: row.id, content: "First" });
      await done(b, "update_lead_note", { note_id, content: "Changed" });
      expect((await done(b, "get_lead_detail", { lead_id: row.id })).notes).toMatchObject([{ id: note_id, content: "Changed" }]);
      const other = await h.signedIn("other@example.com");
      await refused(other.b, "delete_lead_note", { note_id }, "NOT_FOUND", 404);
      await done(b, "delete_lead_note", { note_id });
      await refused(b, "update_lead_note", { note_id, content: "x" }, "NOT_FOUND", 404);
    });

    it("goes when it is deleted, unless the person has a file elsewhere", async () => {
      const { b, org } = await h.signedIn();
      const [plain, buyer] = [await lead(org.id), await lead(org.id, { name: "Buyer", email: "b@example.com" })];
      await h.db.crm_deals.create({ data: { organization_id: org.id, title: "Hers", contact_id: buyer.id } });
      await done(b, "delete_lead", { lead_id: plain.id });
      await done(b, "delete_lead", { lead_id: buyer.id });
      expect(await h.db.crm_contacts.findMany()).toMatchObject([{ id: buyer.id, lead_status: null }]);
      await refused(b, "delete_lead", { lead_id: buyer.id }, "NOT_FOUND", 404);
    });

    it("is listed, filtered and searched, by its number too", async () => {
      const { b, org } = await h.signedIn();
      const cold = await lead(org.id, { name: "Cold", score: 10, source: "website" });
      const hot = await lead(org.id, { name: "Hot One", score: 90, email: "hot@example.com" });
      await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Not a lead", lead_status: null } });
      const list = async (query: string) => (await b.get(`/api/records/leads?${query}`).expect(200)).body.data.map((l: { id: string }) => l.id);
      expect(await list("")).toEqual([hot.id, cold.id]);
      expect(await list("order=low")).toEqual([cold.id, hot.id]);
      expect(await list("source=website")).toEqual([cold.id]);
      expect(await list("q=LEAD-000002")).toEqual([hot.id]);
      await b.post("/api/records/leads", { name: "x" }).expect(405);
      await refused(b, "search_leads", { q: " " }, "VALIDATION");
      expect(await done(b, "search_leads", { query: "hot@" })).toMatchObject({ count: 1, leads: [{ lead_id: hot.id, lead_number: "LEAD-000002" }] });
    });
  });

  describe("is there a lead yet?", () => {
    const talk = async (org: string, contact_id: string, channel = "whatsapp", contact_name: string | null = "Omar") => {
      const card = await h.app.get(IntegrationsService).create(org, channel, { name: channel, provider_identifier: `${channel}-${contact_id}`, access_token: "t" });
      return h.db.conversations.create({ data: { organization_id: org, integration_id: card.id, channel, contact_id, contact_name } });
    };

    it("one for a conversation, one for a person, one for a source", async () => {
      const { org } = await h.signedIn();
      const first = await talk(org.id, "201001112222");
      const one = (await leads.ensure(org.id, null, first))!;
      expect(one).toMatchObject({ made: true, lead: { name: "Omar", source: "whatsapp", phone: "201001112222", lead_status: "new", lead_number: 1 } });
      expect(await leads.ensure(org.id, null, first)).toMatchObject({ made: false, lead: { id: one.lead.id } });
      // The same person from another place.
      const second = await talk(org.id, "201001112222", "sms");
      expect(await leads.ensure(org.id, one.lead, second)).toMatchObject({ made: false, lead: { id: one.lead.id, conversation_id: first.id } });
      // Two strangers without a name.
      const strangers = [await talk(org.id, "77", "messenger", null), await talk(org.id, "78", "messenger", null)];
      const made = [await leads.ensure(org.id, null, strangers[0]), await leads.ensure(org.id, null, strangers[1])];
      expect(made.map((m) => m!.lead.name)).toEqual(["Lead from messenger", "Lead from messenger"]);
      expect(made[0]!.lead.id).not.toBe(made[1]!.lead.id);
      const bySource = [await leads.ensure(org.id, null, null, { source: "partner-form", name: "Form" }), await leads.ensure(org.id, null, null, { source: "partner-form" })];
      expect(bySource[0]!.lead.id).toBe(bySource[1]!.lead.id);
    });

    it("uses what is known of the person, and never points a lead at somebody else", async () => {
      const { org } = await h.signedIn();
      const sara = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Sara", email: "sara@example.com", company: "Blue", lead_status: null } });
      const chat = await talk(org.id, "99", "messenger");
      expect((await leads.ensure(org.id, sara, chat, { company: "Other" }))!).toMatchObject({ made: true, lead: { id: sara.id, company: "Blue", conversation_id: chat.id, lead_status: "new" } });
      const stranger = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Stranger", lead_status: null } });
      expect((await leads.ensure(org.id, stranger, chat))!.lead.id).toBe(sara.id);
    });

    it("answers with nothing when sales is switched off", async () => {
      const { b, org } = await h.signedIn();
      await off(org.id);
      expect(await leads.ensure(org.id, null, null, { name: "X", source: "s" })).toBeNull();
      await refused(b, "create_deal", { product: "X" }, "module_disabled", 403);
      expect(await h.db.crm_contacts.count()).toBe(0);
    });

    it("is what an automation adds, once for each conversation", async () => {
      const { b, org } = await h.signedIn();
      const chat = await talk(org.id, "55", "messenger");
      const { id } = (await b.post("/api/automations", { name: "Add", trigger: "manual", config: {}, steps: [{ type: "contact" }, { type: "deal", title: "From {{name}}" }], active: true }).expect(201)).body;
      for (const text of ["one", "two"]) {
        const run = await h.db.automation_runs.create({ data: { organization_id: org.id, automation_id: id, data: { name: "Omar", text, conversation_id: chat.id } } });
        await h.app.get(AutomationsService).execute(run.id);
        expect(await h.db.automation_runs.findUnique({ where: { id: run.id } })).toMatchObject({ status: "done" });
      }
      const [person, ...rest] = await h.db.crm_contacts.findMany();
      expect(rest).toEqual([]);
      expect(person).toMatchObject({ name: "Omar", lead_status: "new", conversation_id: chat.id });
      expect(await h.db.crm_activities.findMany({ where: { contact_id: person.id, kind: "note" } })).toMatchObject([{ content: "two" }]);
      expect((await h.db.crm_deals.findMany()).map((d) => [d.stage, Number(d.probability), d.contact_id])).toEqual([["new", 0.15, person.id], ["new", 0.15, person.id]]);
    });
  });

  describe("a deal", () => {
    it("starts with the usual chance of its stage", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      await refused(b, "create_deal", { product: "  " }, "VALIDATION");
      for (const [stage, saved, chance] of [["proposal", "proposal", 0.6], ["Negotiation", "negotiation", 0.7], ["lead", "new", 0.15], ["what", "new", 0.15]] as const) expect(await done(b, "create_deal", { product: "Seats", value: 12000, stage })).toMatchObject({ stage: saved, probability: chance });
      const other = await h.db.crm_contacts.create({ data: { organization_id: (await h.signedIn("other@example.com")).org.id, name: "Not ours" } });
      await refused(b, "create_deal", { product: "X", customer_id: other.id }, "NOT_FOUND", 404);
      expect(await h.db.crm_deals.count({ where: { organization_id: org.id } })).toBe(4);
    });

    it("changes, closes with a certain chance, and tells the automations once", async () => {
      const { b, org } = await h.signedIn();
      for (const trigger of ["deal.won", "deal.lost"]) await b.post("/api/automations", { name: trigger, trigger, config: {}, steps: [{ type: "notify", text: "x" }], active: true }).expect(201);
      const row = await deal(org.id, { stage: "negotiation", value: 9000, probability: 0.55 });
      expect(await done(b, "update_deal", { deal_id: row.id, product: "Renamed", value: 12000 })).toMatchObject({ product: "Renamed", stage: "negotiation", probability: 0.55 });
      expect(await done(b, "update_deal", { deal_id: row.id, stage: "Won" })).toMatchObject({ stage: "won", probability: 1 });
      await done(b, "update_deal", { deal_id: row.id, stage: "Won" });
      expect(await h.db.crm_deals.findUnique({ where: { id: row.id } })).toMatchObject({ closed_at: expect.any(Date), events: [{ action: "close_deal", outcome: "won" }] });
      const lost = await deal(org.id, { stage: "proposal", probability: 0.7 });
      expect(await done(b, "update_deal", { deal_id: lost.id, stage: "Lost" })).toMatchObject({ probability: 0 });
      expect((await h.db.automation_runs.findMany({ orderBy: { created_at: "asc" } })).map((r) => (r.data as { deal_id: string }).deal_id)).toEqual([row.id, lost.id]);
      await refused(b, "update_deal", { deal_id: "nope", stage: "Won" }, "NOT_FOUND", 404);
    });

    it("is found by its name or by its customer, and deleted with what belongs to it", async () => {
      const { b, org } = await h.signedIn();
      const sara = await lead(org.id, { name: "Sara Ali" });
      const row = await deal(org.id, { title: "Annual beans", contact_id: sara.id, value: 10 });
      await h.db.crm_deal_scores.create({ data: { organization_id: org.id, deal_id: row.id, win_probability: 0.5 } });
      for (const q of ["beans", "sara"]) expect(await done(b, "search_deals", { q })).toMatchObject({ count: 1, deals: [{ deal_id: row.id, customer: "Sara Ali", value: 10 }] });
      await done(b, "delete_deal", { deal_id: row.id });
      expect(await h.db.crm_deal_scores.count()).toBe(0);
      await refused(b, "delete_deal", { deal_id: row.id }, "NOT_FOUND", 404);
    });

    it("shows its lines, person and scores, and invents nothing for a bare one", async () => {
      const { b, org } = await h.signedIn();
      const sara = await lead(org.id, { name: "Sara", email: "sara@example.com" });
      const row = await deal(org.id, { contact_id: sara.id, value: 5000, stage: "proposal", probability: 0.64, ai_notes: { text: "Call them", risk_factors: ["Quiet"] } });
      await proposal(org.id, { deal_id: row.id, line_items: [{ description: "Setup", quantity: 2, unit_price: 2500 }] });
      await proposal(org.id, { deal_id: row.id, version: 2, proposal_text: "Second", line_items: [{ description: "Seats", quantity: 3, unit_price: 100 }] });
      for (const [n, win_probability] of [0.4, 0.64].entries()) await h.db.crm_deal_scores.create({ data: { organization_id: org.id, deal_id: row.id, win_probability, confidence: 0.8, created_at: new Date(Date.now() - 1000 * (5 - n)) } });
      const seen = await done(b, "get_deal_detail", { deal_id: row.id });
      expect(seen).toMatchObject({ value: 5000, prob: 64, contact: { name: "Sara", email: "sara@example.com", customer_id: sara.id }, line_items: [{ item: "Seats", qty: 3, unit: 100, total: 300 }], proposal: { version: 2, text: "Second" }, score: { prob: 64, confidence: 80, recommended: "Call them", risks: ["Quiet"], history: [40, 64] } });
      expect(seen.timeline.map((t: { kind: string }) => t.kind).sort()).toEqual(["created", "proposal", "proposal", "scored", "scored"]);
      const bare = await done(b, "get_deal_detail", { deal_id: (await deal(org.id)).id });
      expect(bare).toMatchObject({ contact: null, line_items: [], proposal: null, score: { confidence: null, recommended: null, updated_at: null, history: [] } });
      await refused(b, "get_deal_detail", { deal_id: "nope" }, "NOT_FOUND", 404);
    });
  });

  describe("the deal of an order", () => {
    const order = async (b: Browser, org: string, contact = true) => {
      const person = contact ? await lead(org, { name: "Sara", email: "sara@example.com" }) : null;
      const [cup, pot] = [await add(b, "products", { name: "Cup", price: 100 }), await add(b, "products", { name: "Pot", price: 50 })];
      for (const p of [cup, pot]) await b.post("/api/stock/moves", { product_id: p.id, quantity: 9, reason: "purchase" }).expect(201);
      const row = await openOrder(b, [{ refId: cup.id }, { refId: pot.id }], person ? { customerId: person.id } : {});
      return { person, row };
    };
    const only = async () => {
      const all = await h.db.crm_deals.findMany({ where: { origin: "order" } });
      expect(all).toHaveLength(1);
      return all[0];
    };

    it("is one, follows the order to its delivery, and has no chance of winning", async () => {
      const { b, org } = await h.signedIn();
      await b.post("/api/automations", { name: "Won", trigger: "deal.won", config: {}, steps: [{ type: "notify", text: "x" }], active: true }).expect(201);
      const { person, row } = await order(b, org.id);
      const first = await only();
      expect(first).toMatchObject({ title: `${row.orderNumber} — Cup +1`, stage: "qualified", probability: null, payment_status: "open", contact_id: person!.id, source_lead_id: person!.id });
      expect(Number(first.value)).toBe(150);
      expect(await h.db.orders.findUnique({ where: { id: row.id } })).toMatchObject({ deal_id: first.id });
      await walk(b, row.id, "packed");
      expect(await only()).toMatchObject({ id: first.id, stage: "qualified" });
      await walk(b, row.id, "shipped");
      expect(await only()).toMatchObject({ id: first.id, stage: "proposal" });
      await run(b, "order.setPayment", { id: row.id, paymentStatus: "partial", amount: 50 });
      expect(await only()).toMatchObject({ payment_status: "invoiced" });
      await run(b, "order.setPayment", { id: row.id, paymentStatus: "paid" });
      expect(await only()).toMatchObject({ payment_status: "paid", stage: "proposal" });
      await walk(b, row.id, "delivered");
      expect(await only()).toMatchObject({ id: first.id, stage: "won", closed_at: expect.any(Date) });
      // The order already said it was sold.
      expect(await h.db.automation_runs.count()).toBe(0);
    });

    it("stays out of the forecast, the win rate and the list, and cannot be deleted or scored", async () => {
      const { b, org } = await h.signedIn();
      const mine = await deal(org.id, { stage: "qualified", value: 1000, probability: 0.4 });
      const { row } = await order(b, org.id);
      await walk(b, row.id, "delivered");
      expect((await b.get("/api/sales/summary").expect(200)).body).toMatchObject({ open: { count: 1, value: 1000, expected: 400 }, win_rate: null, won_this_month: 0 });
      expect((await b.get("/api/records/deals").expect(200)).body.data.map((d: { id: string }) => d.id)).toEqual([mine.id]);
      const { id } = await only();
      for (const ask of [() => refused(b, "delete_deal", { deal_id: id }, "DEAL_IN_USE"), async () => (await b.del(`/api/records/deals/${id}`).expect(422)).body]) expect(await ask()).toMatchObject({ reason_code: "DEAL_IN_USE", order_number: row.orderNumber });
      await refused(b, "auto_score_deal", { deal_id: id }, "DEAL_IN_USE");
      says({ summary: "x" });
      expect((await done(b, "generate_insights")).pipeline_snapshot).toMatchObject({ total_deals: 1, open_deals: 1, won_deals: 0 });
      await b.del(`/api/records/deals/${mine.id}`).expect(200);
    });

    it("is lost with a cancelled order, and is not made without the section", async () => {
      const { b, org } = await h.signedIn();
      const { row } = await order(b, org.id, false);
      await run(b, "order.cancel", { id: row.id });
      // Sara was only a name on the order; now she is somebody with a file.
      expect(await only()).toMatchObject({ stage: "lost", contact_id: (await h.db.crm_contacts.findFirstOrThrow({ where: { name: "Sara" } })).id });
      const cup = (await h.db.products.findFirst())!;
      await off(org.id);
      await openOrder(b, [{ refId: cup.id }]);
      expect(await h.db.crm_deals.count()).toBe(1);
    });
  });

  describe("the AI", () => {
    it("scores a lead, keeps the history, and gives a fresh score again for free", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      const row = await lead(org.id, { source: "referral" });
      const calls = says({ score: 85, reasoning: "Strong referral", next_steps: ["Call"] });
      expect(await done(b, "qualify_lead", { lead_id: row.id, notes: "Urgent" })).toMatchObject({ score: 85, classification: "hot", cached: false, next_steps: ["Call"], ai_failure: false });
      expect(await done(b, "qualify_lead", { lead_id: row.id })).toMatchObject({ score: 85, classification: "hot", reasoning: "Strong referral", cached: true });
      expect(calls).toHaveLength(1);
      await done(b, "qualify_lead", { lead_id: row.id, force_rescore: true });
      expect(await h.db.crm_lead_scores.count({ where: { contact_id: row.id } })).toBe(2);
      expect(await h.db.crm_contacts.findUnique({ where: { id: row.id } })).toMatchObject({ score: 85, classification: "hot" });
      // Somebody who is not saved can be asked about too.
      expect(await done(b, "qualify_lead", { name: "Y", notes: "z" })).toMatchObject({ lead_id: null, classification: "hot" });
      await refused(b, "qualify_lead", { notes: "z" }, "VALIDATION");
    });

    it("says when it failed, with a score in the middle", async () => {
      const { b, org } = await h.signedIn();
      says(null);
      expect(await done(b, "qualify_lead", { lead_id: (await lead(org.id)).id })).toMatchObject({ score: 50, classification: "warm", ai_failure: true, ai_error: expect.anything() });
      expect(await done(b, "generate_message", { customer_name: "A" })).toMatchObject({ message: "", ai_failure: true });
      expect(await done(b, "generate_proposal", { customer_name: "A", product: "CRM" })).toMatchObject({ proposal_id: null, ai_failure: true });
      expect(await h.db.sales_proposals.count()).toBe(0);
    });

    it("writes messages and keeps the ones for a lead, answers, and notes for a proposal", async () => {
      const { b, org } = await h.signedIn();
      const row = await lead(org.id);
      says({ subject: "Quick intro", message: "Hi there" });
      expect(await done(b, "generate_message", { customer_name: "Acme", product: "CRM" })).toMatchObject({ subject: "Quick intro", message: "Hi there", channel: "email", type: "initial", outreach_id: null, ai_failure: false });
      await done(b, "generate_message", { lead_id: row.id, channel: "whatsapp", type: "follow_up" });
      expect(await done(b, "get_lead_detail", { lead_id: row.id })).toMatchObject({ outreach: [{ channel: "whatsapp", type: "follow_up", body: "Hi there" }], activities: [{ type: "message_generated" }] });
      jest.restoreAllMocks();
      says("Thanks for writing.");
      expect(await done(b, "suggest_reply", { message_text: "Is it there?" })).toMatchObject({ reply: "Thanks for writing.", ai_failure: false });
      expect(await done(b, "suggest_proposal_context", { customer_name: "Acme", product: "CRM", offer: "10% off" })).toMatchObject({ context: "Thanks for writing." });
      await act(b, "suggest_reply", {}).expect(422);
    });

    it("scores a deal without touching the notes of the team", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      const row = await deal(org.id, { stage: "proposal", value: 10000, notes: "human note", probability: 0.1 });
      says({ win_probability: 0.64, confidence: 0.7, recommended_action: "Follow up", risk_factors: ["Stalled"], score_breakdown: [], reasoning: "ok" });
      expect(await done(b, "auto_score_deal", { deal_id: row.id })).toMatchObject({ win_probability: 0.64, confidence: 0.7, recommended_action: "Follow up" });
      const fresh = (await h.db.crm_deals.findUnique({ where: { id: row.id } }))!;
      expect(fresh).toMatchObject({ notes: "human note", ai_notes: { text: "Follow up", risk_factors: ["Stalled"] } });
      expect(Number(fresh.probability)).toBe(0.64);
      expect(await h.db.crm_deal_scores.count({ where: { deal_id: row.id } })).toBe(1);
      // The chance the AI gave stays when the deal moves on.
      expect(await done(b, "update_deal", { deal_id: row.id, stage: "negotiation" })).toMatchObject({ probability: 0.64 });
      await refused(b, "auto_score_deal", { deal_id: "nope" }, "deal_not_found");
    });

    it("reads the pipeline, and tells only admins what was invoiced", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      await lead(org.id, { classification: "hot", score: 90 });
      await deal(org.id, { stage: "won", probability: 1, value: 1000 });
      says({ summary: "Strong quarter", insights: ["Hot leads up"], recommendations: ["Follow up"] });
      const seen = await done(b, "generate_insights");
      expect(seen).toMatchObject({ summary: "Strong quarter", insights: ["Hot leads up"], pipeline_snapshot: { won_deals: 1, hot_leads: 1, total_revenue_invoiced: 0 } });
      expect((await done(member, "generate_insights")).pipeline_snapshot).not.toHaveProperty("total_revenue_invoiced");
    });
  });

  describe("an offer", () => {
    it("is drafted, versioned, and waits for a manager when the price is large", async () => {
      const { b, org } = await h.signedIn("agent@example.com", "USER");
      const row = await deal(org.id, { value: 8000, stage: "proposal" });
      says({ proposal_text: "Our offer", price_suggestion: 1_500_000, line_items: [{ description: "Licence", quantity: 1, unit_price: 1_500_000 }] });
      const one = await done(b, "generate_proposal", { deal_id: row.id, customer_name: "Acme", product: "CRM", needs: "Annual, net 30", context: "Careful with money" });
      expect(one).toMatchObject({ version: 1, requires_approval: true, line_items: [{ description: "Licence" }] });
      expect(await h.db.crm_deals.findUnique({ where: { id: row.id } })).toMatchObject({ needs: "Annual, net 30", notes: "Careful with money" });
      expect(await done(b, "generate_proposal", { proposal_id: one.proposal_id })).toMatchObject({ version: 2 });
      // Saying "approved" is not enough: it counts from a manager.
      await refused(b, "send_proposal", { proposal_id: one.proposal_id, recipient_email: "a@example.com", approve: true }, "requires_approval");
    });

    it("is refused whole when a line is wrong", async () => {
      const { b } = await h.signedIn();
      says({ proposal_text: "x", price_suggestion: 100, line_items: [{ description: "", quantity: 0, unit_price: -5 }] });
      await refused(b, "generate_proposal", { customer_name: "Acme", product: "CRM" }, "invalid_line_items");
      expect(await h.db.sales_proposals.count()).toBe(0);
    });

    it("is called sent only when it left", async () => {
      const { b, org } = await h.signedIn();
      const sara = await lead(org.id, { name: "Sara", email: "sara@example.com" });
      const row = await proposal(org.id, { contact_id: sara.id });
      const calls = says("x");
      expect(await done(b, "send_proposal", { proposal_id: row.id })).toMatchObject({ status: "send_blocked", delivered: false, reason_code: "not_connected", proposal_status: "draft" });
      const nobody = await proposal(org.id);
      await refused(b, "send_proposal", { proposal_id: nobody.id }, "no_recipient");
      await refused(b, "send_proposal", { proposal_id: "nope" }, "proposal_not_found");
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      await refused(member, "send_proposal", { proposal_id: row.id, force: true }, "permission_denied", 403);
      expect(calls).toHaveLength(0);
    });

    it("sends one message for each id, however often it is pressed", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      const sara = await lead(org.id, { name: "Sara", email: "sara@example.com" });
      await h.app.get(IntegrationsService).create(org.id, "sendgrid", { name: "Mail", provider_identifier: "sg", access_token: "t", additional_settings: { from_address: "shop@example.com" } } as never);
      const calls = says("x");
      const input = { customer_id: sara.id, message: "Hello", channel: "sendgrid", client_message_id: "cm-1" };
      await refused(member, "save_and_send", { ...input, force: true }, "permission_denied", 403);
      await refused(b, "save_and_send", { ...input, client_message_id: null }, "missing_client_message_id");
      expect(await done(b, "save_and_send", input)).toMatchObject({ sent_via: "sendgrid", send_error: null, idempotent: false });
      expect(await done(b, "save_and_send", input)).toMatchObject({ sent_via: "sendgrid", idempotent: true, customer_name: "Sara", customer_email: "sara@example.com" });
      expect(calls).toHaveLength(1);
      expect(await h.db.sales_sends.count()).toBe(1);
      expect(await h.db.crm_contacts.findUnique({ where: { id: sara.id } })).toMatchObject({ interaction_count: 1, last_interaction: expect.any(Date) });
      expect(await kinds(sara.id)).toEqual(["message_sent"]);
      expect(await done(b, "save_and_send", { ...input, channel: "whatsapp", client_message_id: "cm-2" })).toMatchObject({ sent_via: "none", send_error: { code: "no_recipient" } });
    });

    it("becomes one invoice, tied both ways, that the deal follows until it is paid", async () => {
      const { b, org } = await h.signedIn();
      const acme = await lead(org.id, { name: "Acme" });
      const row = await deal(org.id, { contact_id: acme.id, stage: "proposal" });
      const offer = await proposal(org.id, { contact_id: acme.id, deal_id: row.id });
      const both = await Promise.all([1, 2].map(() => done(b, "convert_proposal_to_invoice", { proposal_id: offer.id })));
      expect(both[0].invoice_id).toBe(both[1].invoice_id);
      expect(both.map((r) => r.idempotent).sort()).toEqual([false, true]);
      const invoice = (await h.db.finance_invoices.findMany())[0];
      expect(await h.db.finance_invoices.count()).toBe(1);
      expect(invoice).toMatchObject({ source_proposal_id: offer.id, deal_id: row.id, contact_id: acme.id, status: "draft", customer_name: "Acme" });
      expect(Number(invoice.subtotal)).toBe(5000);
      const paid = async () => (await h.db.crm_deals.findUnique({ where: { id: row.id } }))!.payment_status;
      expect(await paid()).toBe("invoiced");
      // Another version of the same offer does not bill them twice.
      const second = await proposal(org.id, { deal_id: row.id, version: 2 });
      expect(await refused(b, "convert_proposal_to_invoice", { proposal_id: second.id }, "deal_already_invoiced")).toMatchObject({ existing_invoice_id: invoice.id });
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      await refused(member, "convert_proposal_to_invoice", { proposal_id: second.id, force_new: true }, "permission_denied", 403);
      await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
      await b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount: Number(invoice.total), method: "cash", paid_on: day() }).expect(201);
      expect(await paid()).toBe("paid");
      expect(await done(b, "convert_proposal_to_invoice", { proposal_id: second.id, force_new: true })).toMatchObject({ idempotent: false });
    });

    it("refuses lines that say nothing, and an offer without any", async () => {
      const { b, org } = await h.signedIn();
      const row = await proposal(org.id);
      await refused(b, "convert_proposal_to_invoice", { proposal_id: row.id, line_items: [{ description: "", quantity: 0, unit_price: -1 }] }, "invalid_line_items");
      await refused(b, "convert_proposal_to_invoice", { proposal_id: (await proposal(org.id, { line_items: [] })).id }, "invalid_line_items");
      expect(await h.db.finance_invoices.count()).toBe(0);
    });

    it("goes all the way: a lead, a deal, an offer, a quote with a link, and an invoice", async () => {
      const { b } = await h.signedIn();
      says({ proposal_text: "Ten seats", price_suggestion: 900, line_items: [{ description: "Seats", quantity: 10, unit_price: 90 }] });
      const { lead_id } = await done(b, "create_lead", { name: "Acme", email: "acme@example.com" });
      const { deal_id } = await done(b, "convert_lead", { lead_id, product: "Seats", value: 900 });
      const { proposal_id } = await done(b, "generate_proposal", { deal_id });
      const quote = (await b.post(`/api/sales/proposals/${proposal_id}/quote`).expect(200)).body;
      expect((await b.post(`/api/sales/proposals/${proposal_id}/quote`).expect(200)).body.id).toBe(quote.id);
      expect(quote).toMatchObject({ status: "draft", deal_id, contact_id: lead_id, items: [{ description: "Seats", quantity: 10, unit_price: 90 }] });
      expect(await done(b, "convert_proposal_to_invoice", { proposal_id })).toMatchObject({ status: "invoice_created", items_count: 1 });
      expect((await b.get("/api/records/proposals?deal_id=" + deal_id).expect(200)).body.data).toHaveLength(1);
    });
  });

  it("counts the numbers of the first page", async () => {
    const { b, org } = await h.signedIn();
    const now = new Date();
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
    await deal(org.id, { title: "Big", stage: "negotiation", value: 3000, probability: 0.7, expected_close: last });
    await deal(org.id, { title: "Small", stage: "new", value: 1000, expected_close: last });
    await deal(org.id, { title: "Far", stage: "qualified", value: 500, expected_close: new Date(Date.now() + 90 * 86_400_000) });
    await lead(org.id, { source: "website", lead_status: "qualified", classification: "hot" });
    await lead(org.id, { source: "website", created_at: new Date(Date.now() - 20 * 86_400_000) });
    await lead(org.id, { source: "referral" });
    const seen = (await b.get("/api/sales/summary").expect(200)).body;
    expect(seen).toMatchObject({
      open: { count: 3, value: 4500, expected: 2450 }, closing_this_month: { count: 2, value: 4000, average: 2000, expected: 2250, biggest: { title: "Big", value: 3000 } },
      leads: { total: 3, this_week: 2, qualified: 1, qualified_rate: 33, hot: 1, sources: [{ source: "website", count: 2 }, { source: "referral", count: 1 }] },
    });
    expect(seen.stages.find((s: { stage: string }) => s.stage === "negotiation")).toEqual({ stage: "negotiation", count: 1, value: 3000 });
  });
});
