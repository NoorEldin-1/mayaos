import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { crm_contacts, Prisma } from "@prisma/client";
import { emailKey, phoneKey, phoneMatches, phoneTail } from "../src/business/crm/contact-key";
import { PartyService } from "../src/business/crm/party.service";
import { SupportService } from "../src/business/support.service";
import { type Harness, startApp } from "./harness";

describe("The comparable form of a contact detail", () => {
  it("trims and lowers an email, and never folds Gmail", () => {
    expect(emailKey("  Sara@Example.COM ")).toBe("sara@example.com");
    for (const blank of ["", "   ", null, undefined]) expect(emailKey(blank)).toBeNull();
    expect(emailKey("a.b@gmail.com")).not.toBe(emailKey("ab@gmail.com"));
    expect(emailKey("Sara+Shop@gmail.com")).toBe("sara+shop@gmail.com");
  });

  it("keeps only the digits of a phone, whatever keyboard wrote them", () => {
    for (const written of ["+966 50 000 1111", "(966) 50-000-1111", "966.50.000.1111", " +966500001111 ", "+٩٦٦ ٥٠ ٠٠٠ ١١١١"]) expect(phoneKey(written)).toBe("966500001111");
    expect(phoneKey("۰۵۰۰۰۰۱۱۱۱")).toBe("0500001111");
    for (const none of ["hello", "", null, undefined]) expect(phoneKey(none)).toBeNull();
  });

  it("takes the last nine digits, but not of a short code", () => {
    expect(phoneTail("+966 50 000 1111")).toBe("500001111");
    expect(phoneTail("0500001111")).toBe("500001111");
    expect(phoneTail("12345678")).toBe("12345678");
    for (const short of ["1111", "123", "ext. 42", null]) expect(phoneTail(short)).toBeNull();
  });

  it("matches with or without the code of the country, and nothing looser", () => {
    expect(phoneMatches("+966 500 001 111", "500001111")).toBe(true);
    expect(phoneMatches("500001111", "+966 500 001 111")).toBe(true);
    // The local 0 is a known miss.
    expect(phoneMatches("0500001111", "966500001111")).toBe(false);
    // Two people on two continents whose numbers end the same.
    expect(phoneMatches("1415500011122", "966500011122")).toBe(false);
    expect(phoneTail("1415500011122")).toBe(phoneTail("966500011122"));
    for (const [a, b] of [["1111", "0500001111"], ["1111", "1111"], ["hello", "hello"], ["24031966512345678", "966500001111"]]) expect(phoneMatches(a, b)).toBe(false);
    expect(phoneMatches(null, "0500001111")).toBe(false);
  });
});

describe("One customer", () => {
  let h: Harness;
  let party: PartyService;
  beforeAll(async () => {
    h = await startApp();
    party = h.app.get(PartyService);
  });
  beforeEach(() => h.reset());
  afterAll(() => h.app.close());

  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const act = (b: Browser, action: string, input: object = {}) => b.post("/api/app/sales/run", { action, input });
  const make = (organization_id: string, data: Partial<Prisma.crm_contactsUncheckedCreateInput> = {}): Promise<crm_contacts> => h.db.crm_contacts.create({ data: { name: "Acme Corp", organization_id, ...data } });
  const fresh = (id: string) => h.db.crm_contacts.findUniqueOrThrow({ where: { id } });
  const invoiceOf = async (b: Browser, contact_id: string, total: number) => {
    const invoice = (await b.post("/api/records/invoices", { contact_id, items: [{ description: "Coffee", quantity: 1, unit_price: total }], tax_rate: 0 }).expect(201)).body;
    await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
    return invoice;
  };
  const pay = (b: Browser, invoice: { id: string }, amount: number) => b.post(`/api/finance/invoices/${invoice.id}/payments`, { amount, method: "cash", paid_on: new Date().toISOString().slice(0, 10) }).expect(201);

  describe("who is this?", () => {
    it("adds a stranger as a prospect, and nobody without a name", async () => {
      const { org } = await h.signedIn();
      const made = (await party.resolveOrCreate(org.id, { name: "New Person", email: "new@example.com" }))!;
      expect(made).toMatchObject({ matched: false, contact: { lifecycle: "prospect", became_customer_at: null, lead_status: null, lead_number: null } });
      expect(await party.resolveOrCreate(org.id, { email: "ghost@example.com" })).toBeNull();
      expect(await party.resolveOrCreate(org.id, {})).toBeNull();
      expect(await h.db.crm_contacts.count()).toBe(1);
    });

    it("finds by email and by phone however they are written, and changes nothing", async () => {
      const { org } = await h.signedIn();
      const sara = await make(org.id, { name: "Sara Ali", email: "Sara@example.com", phone: "+966 50 000 1111" });
      const found = [{ name: "Sara again", email: " SARA@Example.COM " }, ...["966500001111", "(966) 50-000-1111", "+٩٦٦ ٥٠ ٠٠٠ ١١١١"].map((phone) => ({ name: "Someone", phone }))];
      for (const person of found) expect((await party.resolveOrCreate(org.id, person))!).toMatchObject({ matched: true, contact: { id: sara.id } });
      expect(await h.db.crm_contacts.findMany()).toEqual([sara]);
    });

    it("refuses a shared ending, a Messenger id and a short code", async () => {
      const { org } = await h.signedIn();
      await make(org.id, { name: "American", phone: "+1 415 500011122" });
      await make(org.id, { name: "Ends in 1111", phone: "+966 50 000 1111" });
      for (const phone of ["966500011122", "24031966512345678", "1111"]) expect((await party.resolveOrCreate(org.id, { name: "Other", phone }))!.matched).toBe(false);
      expect(await h.db.crm_contacts.count()).toBe(5);
    });

    it("puts the Zoho id first, takes the oldest of two, and stays inside the workspace", async () => {
      const { org } = await h.signedIn();
      const { org: other } = await h.signedIn("other@example.com");
      const zoho = await make(org.id, { zoho_id: "ZC-1" });
      const first = await make(org.id, { email: "dup@example.com", created_at: new Date(Date.now() - 5000) });
      await make(org.id, { email: "dup@example.com" });
      expect((await party.find(org.id, { zohoId: "ZC-1", email: "dup@example.com" }))!.id).toBe(zoho.id);
      for (let i = 0; i < 3; i++) expect((await party.find(org.id, { email: "dup@example.com" }))!.id).toBe(first.id);
      expect(await party.find(other.id, { email: "dup@example.com", zohoId: "ZC-1" })).toBeNull();
    });

    it("uses a name only when asked and when there is nothing better", async () => {
      const { org } = await h.signedIn();
      const acme = await make(org.id);
      expect((await party.resolveOrCreate(org.id, { name: "Acme Corp", nameFallback: true }))!.contact.id).toBe(acme.id);
      expect((await party.resolveOrCreate(org.id, { name: "Acme Corp" }))!.matched).toBe(false);
      const billing = (await party.resolveOrCreate(org.id, { name: "Acme Corp", email: "billing@acme.test", nameFallback: true }))!;
      expect(billing).toMatchObject({ matched: false, contact: { email: "billing@acme.test" } });
    });

    it("makes one record when the same new person arrives twice at once", async () => {
      const { org } = await h.signedIn();
      const both = await Promise.all([1, 2, 3].map(() => party.resolveOrCreate(org.id, { name: "Repeat", phone: "+966500009999" })));
      expect(new Set(both.map((r) => r!.contact.id)).size).toBe(1);
      expect(await h.db.crm_contacts.count()).toBe(1);
    });

    it("links a ticket to somebody we know, and never adds anybody", async () => {
      const { org } = await h.signedIn();
      const support = h.app.get(SupportService);
      const sara = await make(org.id, { email: "sara@example.com", phone: "+966 50 000 1111" });
      expect((await support.open(org, { subject: "Late", channel: "help", contact_email: "SARA@example.com" }, null)).contact_id).toBe(sara.id);
      expect((await support.open(org, { subject: "Late", channel: "help", contact_email: "new@example.com" }, null)).contact_id).toBeNull();
      const card = await h.db.integrations.create({ data: { id: "cx", identifier: "whatsapp", name: "Page", username: "x", organization_id: org.id, provider_identifier: "p" } });
      const chat = (channel: string, contact_id: string) => h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel, contact_id } });
      const whatsapp = await chat("whatsapp", "966500001111");
      expect((await support.open(org, { subject: "Late", channel: "whatsapp", conversation_id: whatsapp.id }, null)).contact_id).toBe(sara.id);
      // A Messenger id is digits too, and is not a phone number.
      const messenger = await chat("messenger", "500001111");
      expect((await support.open(org, { subject: "Late", channel: "messenger", conversation_id: messenger.id }, null)).contact_id).toBeNull();
      expect(await h.db.crm_contacts.count()).toBe(1);
    });
  });

  describe("the rules the table keeps", () => {
    it("fills the keys and the number of the lead on every way in", async () => {
      const { org } = await h.signedIn();
      await h.db.crm_contacts.createMany({ data: ["٠٥٠٠٠٠١١١١", "1111", null].map((phone, i) => ({ organization_id: org.id, name: `P${i}`, phone, email: " A@B.co " })) });
      const rows = await h.db.crm_contacts.findMany({ orderBy: { name: "asc" } });
      expect(rows.map((r) => [r.phone_normalized, r.phone_tail])).toEqual([["0500001111", "500001111"], ["1111", null], [null, null]]);
      expect(rows.map((r) => r.lead_number).sort()).toEqual([1, 2, 3]);
      expect(rows[0]).toMatchObject({ email_normalized: "a@b.co", lead_status: "new", lifecycle: "prospect" });
    });

    it("keeps status and lifecycle saying the same thing", async () => {
      const { org } = await h.signedIn();
      const c = await make(org.id, { status: "customer" });
      expect(c).toMatchObject({ lifecycle: "customer", lead_status: null, lead_number: null });
      const since = c.became_customer_at;
      expect(since).not.toBeNull();
      const change = (data: Prisma.crm_contactsUpdateInput) => h.db.crm_contacts.update({ where: { id: c.id }, data });
      expect(await change({ status: "inactive" })).toMatchObject({ lifecycle: "customer" });
      expect(await change({ lifecycle: "prospect" })).toMatchObject({ status: "inactive", became_customer_at: since });
      expect(await change({ lifecycle: "customer" })).toMatchObject({ status: "customer", became_customer_at: since });
      expect(await change({ status: "lead" })).toMatchObject({ lifecycle: "prospect", became_customer_at: since });
    });

    it("brings records from before the change up to date", async () => {
      const { b, org } = await h.signedIn();
      const old = new Date("2026-03-01T00:00:00Z");
      const make3 = async (name: string, status: string, phone: string | null = null) => make(org.id, { name, status, phone, created_at: old });
      const [lead, buyer, gone, named] = [await make3("Lead", "lead", "+966 50 000 1111"), await make3("Buyer", "lead"), await make3("Gone", "inactive"), await make3("Named", "customer")];
      await pay(b, await invoiceOf(b, buyer.id, 200), 200);
      await pay(b, await invoiceOf(b, lead.id, 200), 50);
      const file = readFileSync(join(__dirname, "../prisma/migrations/20261230070000_one_customer/migration.sql"), "utf8");
      const steps = file.slice(file.indexOf("-- Those already here"), file.indexOf("CREATE INDEX")).split(/;\s*\n/).filter((s) => s.trim());
      expect(steps).toHaveLength(4);
      await h.db.$executeRawUnsafe('ALTER TABLE "crm_contacts" DISABLE TRIGGER crm_contacts_rules');
      try {
        await h.db.$executeRawUnsafe(`UPDATE crm_contacts SET email_normalized = NULL, phone_normalized = NULL, phone_tail = NULL, lifecycle = 'prospect', became_customer_at = NULL, total_spend = 0, lead_number = NULL, lead_status = 'new', updated_at = '2026-03-01'`);
        await h.db.crm_contacts.updateMany({ where: { id: buyer.id }, data: { status: "lead", updated_at: old } });
        for (const step of steps) await h.db.$executeRawUnsafe(step);
      } finally {
        await h.db.$executeRawUnsafe('ALTER TABLE "crm_contacts" ENABLE TRIGGER crm_contacts_rules');
      }
      expect(await fresh(lead.id)).toMatchObject({ phone_tail: "500001111", lifecycle: "prospect", lead_status: "new" });
      expect(Number((await fresh(lead.id)).total_spend)).toBe(50);
      expect(await fresh(buyer.id)).toMatchObject({ lifecycle: "customer", status: "customer", lead_status: "converted", updated_at: old });
      expect((await fresh(buyer.id)).became_customer_at).not.toBeNull();
      expect(Number((await fresh(buyer.id)).total_spend)).toBe(200);
      expect(await fresh(gone.id)).toMatchObject({ lifecycle: "prospect", lead_status: "lost" });
      // Nobody knows since when, so nothing is made up.
      expect(await fresh(named.id)).toMatchObject({ lifecycle: "customer", lead_status: null, lead_number: null, became_customer_at: null });
      expect((await h.db.crm_contacts.findMany({ where: { lead_number: { not: null } } })).map((c) => c.lead_number).sort()).toEqual([1, 2, 3]);
    });
  });

  describe("prospect to customer", () => {
    it("happens with the first full payment, once, and closes the lead", async () => {
      const { b, org } = await h.signedIn();
      const flow = await h.db.automations.create({ data: { organization_id: org.id, name: "Welcome", trigger: "customer.converted", active: true, config: {}, steps: [] } });
      const contact = await make(org.id, { lead_status: "contacted" });
      const first = await invoiceOf(b, contact.id, 100);
      await pay(b, first, 40);
      expect(await fresh(contact.id)).toMatchObject({ lifecycle: "prospect", lead_status: "contacted" });
      expect(Number((await fresh(contact.id)).total_spend)).toBe(40);
      await pay(b, first, 60);
      const now = await fresh(contact.id);
      expect(now).toMatchObject({ lifecycle: "customer", status: "customer", lead_status: "converted" });
      expect(Number(now.total_spend)).toBe(100);
      await pay(b, await invoiceOf(b, contact.id, 30), 30);
      expect(await fresh(contact.id)).toMatchObject({ became_customer_at: now.became_customer_at });
      expect(Number((await fresh(contact.id)).total_spend)).toBe(130);
      expect(await h.db.crm_activities.count({ where: { contact_id: contact.id, kind: "converted" } })).toBe(1);
      expect(await h.db.automation_runs.findMany({ where: { automation_id: flow.id } })).toMatchObject([{ data: { contact_id: contact.id, amount: 100 } }]);
    });

    it("takes money back from the total, but never makes them a prospect again", async () => {
      const { b, org } = await h.signedIn();
      const contact = await make(org.id);
      const invoice = await invoiceOf(b, contact.id, 100);
      await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "paid" }).expect(200);
      expect(Number((await fresh(contact.id)).total_spend)).toBe(100);
      await b.post(`/api/finance/invoices/${invoice.id}/status`, { status: "sent" }).expect(200);
      const after = await fresh(contact.id);
      expect(after.lifecycle).toBe("customer");
      expect(Number(after.total_spend)).toBe(0);
      const { body } = await pay(b, invoice, 70);
      expect(body.paid_amount).toBe(70);
      const { payments } = (await b.get(`/api/finance/invoices/${invoice.id}/payments`).expect(200)).body;
      await b.del(`/api/finance/invoices/${invoice.id}/payments/${payments[0].id}`).expect(200);
      expect(Number((await fresh(contact.id)).total_spend)).toBe(0);
    });

    it("leaves a lead somebody already decided about", async () => {
      const { b, org } = await h.signedIn();
      const contact = await make(org.id, { lead_status: "lost" });
      await pay(b, await invoiceOf(b, contact.id, 10), 10);
      expect(await fresh(contact.id)).toMatchObject({ lifecycle: "customer", lead_status: "lost" });
      expect(await h.db.crm_activities.count()).toBe(0);
    });
  });

  describe("the actions", () => {
    it("lists by name, a page at a time, with the counts", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      await make(org.id, { name: "Alpha", status: "customer", email: "a@example.com", total_spend: 500 });
      await make(org.id, { name: "Beta", phone: "+966 50 000 1234" });
      for (const n of [3, 1, 2]) await make(org.id, { name: `Customer ${n}` });
      const all = (await act(b, "list_customers").expect(200)).body;
      expect(all).toMatchObject({ total: 5, page: 1, per_page: 25, kpis: { total: 5, customers: 1, prospects: 4, lifetime_value: 500 } });
      expect(all.items.map((c: { name: string }) => c.name)).toEqual(["Alpha", "Beta", "Customer 1", "Customer 2", "Customer 3"]);
      const names = async (input: object) => (await act(b, "list_customers", input).expect(200)).body.items.map((c: { name: string }) => c.name);
      expect(await names({ lifecycle: "customer" })).toEqual(["Alpha"]);
      expect(await names({ q: "a@example" })).toEqual(["Alpha"]);
      expect(await names({ q: "500001234" })).toEqual(["Beta"]);
      expect(await names({ q: "nobody" })).toEqual([]);
      expect(await names({ q: "%" })).toEqual([]);
      expect(await names({ per_page: 2, page: 2 })).toEqual(["Customer 1", "Customer 2"]);
      // Amounts are for admins, here and in the plain list.
      const theirs = (await act(member, "list_customers").expect(200)).body;
      expect(theirs.kpis.lifetime_value).toBeNull();
      expect(theirs.items[0].total_spend).toBeNull();
      expect((await member.get("/api/records/contacts").expect(200)).body.data[0]).not.toHaveProperty("total_spend");
      expect((await b.get("/api/records/contacts?q=Alpha").expect(200)).body.data[0].total_spend).toBe(500);
      const { b: stranger } = await h.signedIn("other@example.com");
      expect((await act(stranger, "list_customers").expect(200)).body.total).toBe(0);
    });

    it("shows everything that names the person", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      const card = await h.db.integrations.create({ data: { id: "cy", identifier: "whatsapp", name: "Page", username: "y", organization_id: org.id, provider_identifier: "p" } });
      const chat = await h.db.conversations.create({ data: { organization_id: org.id, integration_id: card.id, channel: "whatsapp", contact_id: "1", last_message_at: new Date() } });
      const own = { organization_id: org.id };
      const contact = await make(org.id, { conversation_id: chat.id });
      const mine = { ...own, contact_id: contact.id };
      await h.db.orders.create({ data: { ...mine, order_number: "SO-2026-00001", total: 900 } });
      await h.db.crm_deals.create({ data: { ...mine, title: "Retainer", stage: "qualified", value: 4000 } });
      await h.db.support_tickets.create({ data: { ...mine, number: 1, subject: "Late", channel: "help", due_at: new Date() } });
      await invoiceOf(b, contact.id, 900);
      const page = (await act(b, "get_customer_detail", { customer_id: contact.id }).expect(200)).body;
      expect(page).toMatchObject({
        customer: { id: contact.id, lifecycle: "prospect" }, leads: [{ lead_number: "LEAD-000001", status: "new" }], orders: [{ order_number: "SO-2026-00001" }], deals: [{ title: "Retainer" }], invoices: [{ total: 900 }], tickets: [{ subject: "Late" }], conversations: [{ id: chat.id }],
      });
      expect((await act(member, "get_customer_detail", { customer_id: contact.id }).expect(200)).body.invoices).toBeNull();
      expect((await b.get(`/api/sales/contacts/${contact.id}`).expect(200)).body).toMatchObject({ conversations: [{ id: chat.id }], contact: { lead_code: "LEAD-000001" } });
      const { b: stranger } = await h.signedIn("other@example.com");
      for (const [who, id] of [[b, "nope"], [stranger, contact.id]] as const) expect((await act(who, "get_customer_detail", { customer_id: id }).expect(404)).body.reason_code).toBe("NOT_FOUND");
    });

    it("opens the file of somebody who is already here", async () => {
      const { b, org } = await h.signedIn();
      const known = await make(org.id, { email: "billing@acme.test" });
      expect((await act(b, "create_customer", { name: "Acme Ltd", email: "BILLING@Acme.test" }).expect(200)).body).toMatchObject({ matched: true, customer: { id: known.id, name: "Acme Corp" } });
      expect((await act(b, "create_customer", { name: "Brand New", phone: "+966500009999" }).expect(200)).body).toMatchObject({ matched: false, customer: { lifecycle: "prospect" } });
      expect(await h.db.crm_contacts.count()).toBe(2);
      await act(b, "create_customer", { name: "  " }).expect(422);
      await act(b, "create_customer", { name: "X", email: "not-an-email" }).expect(422);
    });

    it("changes only what was sent, and clears what was sent empty", async () => {
      const { b, org } = await h.signedIn();
      const c = await make(org.id, { email: "keep@acme.test", phone: "+966500001111", preferred_channel: "email" });
      await act(b, "update_customer", { customer_id: c.id, phone: "+966 50 000 3333", preferred_channel: " " }).expect(200);
      expect(await fresh(c.id)).toMatchObject({ name: "Acme Corp", email: "keep@acme.test", phone: "+966 50 000 3333", phone_normalized: "966500003333", phone_tail: "500003333", preferred_channel: null });
      await act(b, "update_customer", { customer_id: c.id, name: "" }).expect(422);
      const { b: stranger } = await h.signedIn("other@example.com");
      await act(stranger, "update_customer", { customer_id: c.id, name: "x" }).expect(404);
    });

    it("finds by part of a name, an email or a phone", async () => {
      const { b, org } = await h.signedIn();
      const c = await make(org.id, { phone: "+966 50 000 1111", customer_tier: "gold" });
      for (const input of [{ q: "acme" }, { query: "500001111" }, { name: "Corp" }]) expect((await act(b, "find_customer", input).expect(200)).body).toMatchObject({ count: 1, customers: [{ customer_id: c.id, tier: "gold" }] });
      expect((await act(b, "find_customer", { q: " " }).expect(422)).body.reason_code).toBe("VALIDATION");
    });

    it("merges: everything moves, money adds up, the earlier date wins", async () => {
      const { b, org } = await h.signedIn();
      const keep = await make(org.id, { credit_balance: 5, interaction_count: 2 });
      const drop = await make(org.id, { name: "ACME Corporation", phone: "+966500001111", credit_balance: 7, interaction_count: 3 });
      await pay(b, await invoiceOf(b, keep.id, 100), 100);
      await pay(b, await invoiceOf(b, drop.id, 250), 250);
      const early = new Date("2025-01-01T00:00:00Z");
      await h.db.crm_contacts.update({ where: { id: drop.id }, data: { became_customer_at: early } });
      const mine = { organization_id: org.id, contact_id: drop.id };
      const order = await h.db.orders.create({ data: { ...mine, order_number: "SO-2026-00001" } });
      const booking = await h.db.appointments.create({ data: { ...mine, name: "x", starts_at: new Date(), ends_at: new Date() } });
      const done = (await act(b, "merge_customers", { customer_id: keep.id, merge_id: drop.id }).expect(200)).body;
      expect(done).toMatchObject({ customer: { id: keep.id, total_spend: 350, lifecycle: "customer", phone: "+966500001111" }, moved: { orders: 1, finance_invoices: 1, appointments: 1 } });
      expect(await h.db.crm_contacts.findMany()).toMatchObject([{ id: keep.id, became_customer_at: early, interaction_count: 5 }]);
      expect(Number((await fresh(keep.id)).credit_balance)).toBe(12);
      expect((await h.db.orders.findUniqueOrThrow({ where: { id: order.id } })).contact_id).toBe(keep.id);
      expect((await h.db.appointments.findUniqueOrThrow({ where: { id: booking.id } })).contact_id).toBe(keep.id);
      expect((await act(b, "merge_customers", { customer_id: keep.id, merge_id: keep.id }).expect(422)).body.reason_code).toBe("VALIDATION");
      await act(b, "merge_customers", { customer_id: keep.id, merge_id: drop.id }).expect(404);
      expect(await h.db.crm_contacts.count()).toBe(1);
    });

    it("lets a member write, and only an admin merge or say who is a customer", async () => {
      const { b, org } = await h.signedIn();
      const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
      const [keep, drop] = [await make(org.id), await make(org.id, { name: "Drop" })];
      await act(member, "create_customer", { name: "By a member" }).expect(200);
      await act(member, "update_customer", { customer_id: keep.id, name: "Renamed" }).expect(200);
      for (const [action, input] of [["merge_customers", { customer_id: keep.id, merge_id: drop.id }], ["set_customer_lifecycle", { customer_id: keep.id, lifecycle: "customer" }]] as const) expect((await act(member, action, input).expect(403)).body.reason_code).toBe("permission_denied");
      await member.post(`/api/sales/contacts/${keep.id}/merge`, { from: drop.id }).expect(403);
      await member.patch(`/api/records/contacts/${keep.id}`, { status: "customer" }).expect(422);
      await member.patch(`/api/records/contacts/${keep.id}`, { status: "lead", notes: "x" }).expect(200);
      expect(await h.db.crm_contacts.count()).toBe(3);

      expect((await act(b, "set_customer_lifecycle", { customer_id: keep.id, lifecycle: "customer" }).expect(200)).body.customer).toMatchObject({ lifecycle: "customer" });
      const since = (await fresh(keep.id)).became_customer_at;
      expect(since).not.toBeNull();
      await act(b, "set_customer_lifecycle", { customer_id: keep.id, lifecycle: "prospect" }).expect(200);
      expect(await fresh(keep.id)).toMatchObject({ lifecycle: "prospect", status: "lead", became_customer_at: since });
      await act(b, "set_customer_lifecycle", { customer_id: keep.id, lifecycle: "friend" }).expect(422);
    });

    it("does not delete somebody the books still name", async () => {
      const { b, org } = await h.signedIn();
      const [buyer, nobody] = [await make(org.id), await make(org.id)];
      await invoiceOf(b, buyer.id, 10);
      await b.del(`/api/records/contacts/${buyer.id}`).expect(422);
      await b.del(`/api/records/contacts/${nobody.id}`).expect((r) => expect(r.status).toBeLessThan(300));
    });
  });
});
