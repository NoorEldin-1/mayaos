import { schedule } from "../src/business/finance/finance.service";
import { startsRight, visual } from "../src/business/finance/pdf";
import { RemindersService } from "../src/business/reminders.service";
import { costOf } from "../src/shared/totals";
import { chair, done as shop, openOrder, type Row, walk } from "./catalog-kit";
import { books, day, environment } from "./finance-kit";
import { type Harness, startApp } from "./harness";

const line = (unit_price: number, quantity = 1, discount?: number) => ({ description: "x", quantity, unit_price, ...(discount === undefined ? {} : { discount }) });

describe("What a bill comes to", () => {
  it.each([
    ["the tax on top", [line(1000, 2)], { tax_rate: 5 }, [2000, 0, 100, 2100]],
    ["no tax", [line(500, 2), line(100)], {}, [1100, 0, 0, 1100]],
    ["a discount on a line", [line(100, 2, 20)], { tax_rate: 10 }, [180, 0, 18, 198]],
    ["a line that is given away", [line(50, 1, 80), line(10)], { tax_rate: 10 }, [10, 0, 1, 11]],
    ["an amount off before the tax", [line(1000)], { tax_rate: 10, discount_type: "flat", discount_value: 100 }, [1000, 100, 90, 990]],
    ["a percent off before the tax", [line(1000)], { tax_rate: 10, discount_type: "percent", discount_value: 25 }, [1000, 250, 75, 825]],
    ["never less than nothing", [line(100)], { tax_rate: 10, discount_type: "flat", discount_value: 500 }, [100, 100, 0, 0]],
    ["prices with the tax inside", [line(110)], { tax_rate: 10, tax_inclusive: true }, [100, 0, 10, 110]],
    ["an amount off prices with the tax inside", [line(110)], { tax_rate: 10, tax_inclusive: true, discount_type: "flat", discount_value: 10 }, [100, 10, 10, 100]],
    ["halves of a cent", [line(33.33, 3)], { tax_rate: 14 }, [99.99, 0, 14, 113.99]],
  ])("%s", (_name, items, terms, [subtotal, discount, tax, total]) => {
    expect(costOf(items as never, terms)).toMatchObject({ subtotal, discount, tax, total });
  });

  it("splits into parts whose sum is exact, on the days of the calendar", () => {
    const today = new Date("2026-01-10");
    const parts = schedule({ count: 3, first_due_date: new Date("2026-01-31") }, 100, today);
    expect(parts.map((p) => [p.amount, p.due_on.toISOString().slice(0, 10)])).toEqual([[33.33, "2026-01-31"], [33.33, "2026-02-28"], [33.34, "2026-03-31"]]);
    expect(schedule({ count: 2, frequency: "weekly" }, 10, today).map((p) => p.due_on.toISOString().slice(0, 10))).toEqual(["2026-01-17", "2026-01-24"]);
    expect(schedule({ count: 12 }, 999.99, today).reduce((s, p) => s + Math.round(p.amount * 100), 0)).toBe(99999);
    expect(() => schedule({ count: 12 }, 0.05, today)).toThrow("too little");
    expect(() => schedule({ installments: [{ amount: 40 }, { amount: 50 }] }, 100, today)).toThrow("add up to 100");
  });

  it("writes Arabic from the right, and numbers inside it from the left", () => {
    expect(visual("فاتورة 120", true)[0]).toContain("120");
    expect(visual("Invoice 120", false).join("")).toBe("Invoice 120");
    expect([startsRight("12 Nile St, القاهرة", true), startsRight("تصميم Logo", false), startsRight("2027", true)]).toEqual([false, true, true]);
  });
});

describe("Finance", () => {
  let h: Harness;
  const env = environment();
  const { runner, customer, invoice, fresh, says, connect, off, told } = books(() => h);
  const { act, done, refused } = runner("finance");
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => { await h.reset(); env.start(); });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => { env.end(); await h.app.close(); });

  const items = [{ description: "Service", quantity: 1, unit_price: 1000 }];
  const spend = async (id: string) => Number((await h.db.crm_contacts.findUniqueOrThrow({ where: { id } })).total_spend);

  describe("an invoice", () => {
    it("takes the tax of the place it goes to", async () => {
      const { b } = await h.signedIn();
      await b.post("/api/records/tax_rates", { region: "AE", rate: 5, label: "VAT" }).expect(201);
      expect((await b.post("/api/records/tax_rates", { region: "ae", rate: 7 }).expect(422)).body.errors.region).toEqual(["This place already has a rate."]);
      const made = await done(b, "create_invoice", { region: "AE", items: [{ description: "Consulting", quantity: 2, unit_price: 1000 }], customer_name: "Acme" });
      expect(made.invoice).toMatchObject({ subtotal: 2000, tax: 100, total: 2100, status: "draft", tax_breakdown: [{ rate: 5, amount: 100 }] });
      expect(await fresh(made.id)).toMatchObject({ region: "AE", status: "draft", number: 1 });
      expect(await done(b, "apply_tax_rules", { region: "AE", items })).toMatchObject({ subtotal: 1000, tax: 50, total: 1050 });
      // A place nobody wrote down has no tax.
      expect(await done(b, "apply_tax_rules", { region: "XX", items })).toMatchObject({ tax: 0 });
      // A rate by hand takes its place, and the place comes back when it is chosen again.
      expect(await done(b, "update_invoice", { invoice_id: made.id, tax_rate: 10 })).toMatchObject({ total: 2200 });
      expect((await fresh(made.id)).region).toBeNull();
      expect(await done(b, "update_invoice", { invoice_id: made.id, region: "AE" })).toMatchObject({ total: 2100 });
    });

    it("keeps its header, its currency and the discount of each line", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/business-settings", { currency: "EUR" }).expect(200);
      const { id } = await customer(org.id, { credit_limit: 100_000 });
      const made = await done(b, "create_invoice", { customer_id: id, reference_number: "PO-99", payment_terms: "Net 14", tax_rate: 10, items: [{ description: "Setup", quantity: 2, unit_price: 100, discount: 20 }] });
      expect(made.invoice).toMatchObject({ subtotal: 180, tax: 18, total: 198, currency: "EUR" });
      expect(await fresh(made.id)).toMatchObject({ reference_number: "PO-99", payment_terms: "Net 14", currency: "EUR", items: [{ description: "Setup", quantity: 2, unit_price: 100, discount: 20 }] });
      const detail = await done(b, "get_invoice_detail", { invoice_id: made.id });
      expect(detail).toMatchObject({ status: "ok", plan: null, payments: [], credits: [], items: [{ description: "Setup", discount: 20 }], invoice: { editable: true, remaining: 198, paymentTerms: "Net 14" } });
      expect(await done(b, "update_invoice", { invoice_id: made.id, reference_number: "PO-100", items: [{ description: "Bigger", quantity: 1, unit_price: 500 }], tax_rate: 0 })).toMatchObject({ status: "updated", total: 500 });
      expect(await fresh(made.id)).toMatchObject({ reference_number: "PO-100", items: [{ description: "Bigger", quantity: 1, unit_price: 500 }] });
      // What was sent is not changed any more.
      await h.db.finance_invoices.update({ where: { id: made.id }, data: { status: "sent" } });
      await refused(b, "update_invoice", { invoice_id: made.id, reference_number: "X" }, "invoice_locked");
      expect((await done(b, "get_invoice_detail", { invoice_id: made.id })).invoice.editable).toBe(false);
    });

    it("forgets a discount when its kind is taken away", async () => {
      const { b } = await h.signedIn();
      const { body } = await b.post("/api/records/invoices", { customer_name: "A", items, tax_rate: 0, discount_type: "percent", discount_value: 10 }).expect(201);
      expect(body).toMatchObject({ discount: 100, total: 900 });
      expect((await b.patch(`/api/records/invoices/${body.id}`, { discount_type: null }).expect(200)).body).toMatchObject({ discount: 0, discount_value: 0, total: 1000 });
      expect((await b.patch(`/api/records/invoices/${body.id}`, { discount_type: "percent", discount_value: 101 }).expect(422)).body.errors.discount_value).toHaveLength(1);
    });

    it("does not go beyond what the customer may owe, unless somebody insists", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id, { credit_limit: 1500 });
      await invoice(org.id, 1200, { contact_id: id });
      const said = await refused(b, "create_invoice", { customer_id: id, items, tax_rate: 0 }, "credit_limit_exceeded");
      expect(said.credit_check).toEqual({ allowed: false, outstanding: 1200, limit: 1500, over_by: 700 });
      await b.post("/api/records/invoices", { contact_id: id, items, tax_rate: 0 }).expect(422);
      expect(await h.db.finance_invoices.count()).toBe(1);
      expect(await done(b, "check_credit_limit", { customer_id: id, amount: 300 })).toMatchObject({ allowed: true, over_by: 0 });
      expect(await done(b, "check_credit_limit", { customer_id: id, amount: 301 })).toMatchObject({ allowed: false, over_by: 1 });
      expect(await done(b, "check_credit_limit", { customer_id: id, amount: 301, override: true })).toMatchObject({ allowed: true });
      expect((await done(b, "create_invoice", { customer_id: id, items, tax_rate: 0, skip_credit_check: true })).invoice.total).toBe(1000);
    });

    it("needs lines that make sense, and an admin", async () => {
      const { b, org } = await h.signedIn();
      for (const bad of [undefined, [], [{ description: "", quantity: 0, unit_price: -5 }], [{ description: "x", quantity: 1 }]]) await refused(b, "create_invoice", { customer_name: "A", items: bad }, "invalid_line_items");
      await refused(b, "create_invoice", { customer_id: "nobody", items }, "customer_not_found");
      for (const role of ["USER", "MANAGER"]) {
        const other = (await h.signedIn(`a-${role.toLowerCase()}@example.com`, role, org.id)).b;
        for (const action of ["create_invoice", "record_payment", "mark_overdue", "create_quick_invoice", "get_financial_kpis"]) await refused(other, action, { items, customer_name: "A", total: 5 }, "permission_denied");
      }
      expect(await h.db.finance_invoices.count()).toBe(0);
    });

    it("is written in one line for somebody new", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/business-settings", { currency: "SAR" }).expect(200);
      await invoice(org.id, 10, { number: 7, status: "draft", currency: "SAR" });
      const sent = await done(b, "create_quick_invoice", { customer_name: "Globex", total: 1200, status: "sent" });
      expect(sent).toMatchObject({ status: "ok", invoice_number: "#8", invoice_status: "sent", total: 1200 });
      expect(await fresh(sent.id)).toMatchObject({ currency: "SAR", items: [{ description: "Invoice #8", quantity: 1, unit_price: 1200 }] });
      expect(await h.db.crm_contacts.count({ where: { name: "Globex" } })).toBe(1);
      const paid = await done(b, "create_quick_invoice", { customer_name: "Globex", total: 500, status: "paid" });
      expect(await fresh(paid.id)).toMatchObject({ status: "paid" });
      expect(Number((await fresh(paid.id)).paid_amount)).toBe(500);
      // The same name is the same person.
      expect(await h.db.crm_contacts.count({ where: { name: "Globex" } })).toBe(1);
      expect((await fresh((await done(b, "create_quick_invoice", { customer_name: "Late", total: 5, status: "overdue" })).id)).due_on < new Date(day())).toBe(true);
      const { errors } = await refused(b, "create_quick_invoice", { customer_name: "   ", total: 100 }, "VALIDATION");
      expect(errors.customer_name).toHaveLength(1);
      expect(await h.db.finance_invoices.count()).toBe(4);
    });

    it("belongs to its own workspace, and stops with the section", async () => {
      const { b, org } = await h.signedIn();
      const made = await done(b, "create_invoice", { customer_name: "A", items });
      const other = await h.signedIn("other@example.com");
      for (const action of ["get_invoice_detail", "send_invoice", "record_payment", "cancel_invoice", "issue_credit_note", "create_payment_plan", "send_reminder", "escalate_to_ops"]) await refused(other.b, action, { invoice_id: made.id, amount: 5 }, "invoice_not_found");
      await other.b.get(`/api/finance/invoices/${made.id}/pdf`).expect(404);
      expect((await done(other.b, "get_financial_kpis")).outstanding).toBe(0);
      expect((await other.b.get("/api/finance/ledger").expect(200)).body.lines).toEqual([]);
      await off(org.id, "finance");
      expect((await act(b, "get_financial_kpis")).status).toBe(403);
    });
  });

  describe("a payment", () => {
    it("in two parts settles the bill, the deal and the customer", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const deal = await h.db.crm_deals.create({ data: { organization_id: org.id, title: "Deal", contact_id: id, stage: "won", value: 1000 } });
      const made = await done(b, "create_invoice", { customer_id: id, deal_id: deal.id, items, tax_rate: 0 });
      await refused(b, "record_payment", { invoice_id: made.id, amount: 100 }, "invalid_invoice_status");
      await h.db.finance_invoices.update({ where: { id: made.id }, data: { status: "sent" } });
      expect(await done(b, "record_payment", { invoice_id: made.id, amount: 400 })).toMatchObject({ remaining_balance: 600, invoice_status: "sent", credit_applied: 0 });
      expect(await done(b, "record_payment", { invoice_id: made.id, amount: 600, payment_method: "credit_card", reference: "TX1" })).toMatchObject({ remaining_balance: 0, invoice_status: "paid", amount_paid_total: 1000 });
      expect(await h.db.finance_payments.findFirstOrThrow({ where: { amount: 600 } })).toMatchObject({ method: "card", reference: "TX1" });
      expect((await h.db.crm_deals.findUniqueOrThrow({ where: { id: deal.id } })).payment_status).toBe("paid");
      expect(await spend(id)).toBe(1000);
      const note = await h.db.notifications.findFirstOrThrow({ where: { type: "payment_recorded" } });
      expect(note.content).toMatch(/Acme.*400/);
    });

    it("is not more than what is left, unless the rest stays as credit", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 198, { contact_id: id });
      const said = await refused(b, "record_payment", { invoice_id: bill.id, amount: 250 }, "payment_exceeds_balance");
      expect(said.remaining_balance).toBe(198);
      expect([await h.db.finance_payments.count(), await spend(id)]).toEqual([0, 0]);
      expect(await done(b, "record_payment", { invoice_id: bill.id, amount: 250, allow_overpayment: true })).toMatchObject({ invoice_status: "paid", credit_applied: 52, customer_credit_balance: 52, remaining_balance: 0 });
      expect(await told("overpayment_credited")).toBe(1);
      // Taken back, it takes the credit with it.
      const { id: payment } = await h.db.finance_payments.findFirstOrThrow();
      await b.del(`/api/finance/invoices/${bill.id}/payments/${payment}`).expect(200);
      expect(Number((await h.db.crm_contacts.findUniqueOrThrow({ where: { id } })).credit_balance)).toBe(0);
      expect(await fresh(bill.id)).toMatchObject({ status: "sent", paid_on: null });
    });

    it("has a day that exists and has come, and an amount", async () => {
      const { b, org } = await h.signedIn();
      const bill = await invoice(org.id, 500);
      expect((await act(b, "record_payment", { invoice_id: bill.id, amount: 100, payment_date: "not-a-real-date" })).status).toBe(422);
      await refused(b, "record_payment", { invoice_id: bill.id, amount: 100, payment_date: day(5) }, "invalid_date");
      for (const amount of [0, -5, null]) await refused(b, "record_payment", { invoice_id: bill.id, amount }, "invalid_amount");
      expect(await h.db.finance_payments.count()).toBe(0);
    });

    it("at the same moment as others never pays the bill twice", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 1000, { contact_id: id });
      const all = await Promise.all(Array.from({ length: 5 }, () => act(b, "record_payment", { invoice_id: bill.id, amount: 600 })));
      expect(all.map((r) => r.status).sort()).toEqual([200, 422, 422, 422, 422]);
      const rest = await Promise.all([1, 2, 3].map(() => act(b, "record_payment", { invoice_id: bill.id, amount: 200 })));
      expect(rest.filter((r) => r.status === 200)).toHaveLength(2);
      expect(await fresh(bill.id)).toMatchObject({ status: "paid" });
      expect(await spend(id)).toBe(1000);
    });

    it("from outside finds its invoice by the amount and the number", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 700, { number: 700, contact_id: id });
      const twin = await invoice(org.id, 700, { number: 701, contact_id: id });
      expect(await done(b, "reconcile_payment", { amount: 700, reference: "INV-701", customer_id: id })).toMatchObject({ matched: true, confidence: 1, invoice_id: twin.id, payment_id: expect.any(String) });
      expect(await fresh(twin.id)).toMatchObject({ status: "paid" });
      // The amount alone is not enough, and neither is too much money.
      const unsure = await done(b, "reconcile_payment", { amount: 700 });
      expect(unsure).toMatchObject({ matched: false, payment_id: null, confidence: 0.7, candidates: [{ invoice_id: bill.id, amount_diff: 0 }] });
      expect(await done(b, "reconcile_payment", { amount: 710, reference: "700" })).toMatchObject({ matched: false, overpayment: true });
      expect((await h.db.finance_reconcile_log.findMany({ orderBy: { created_at: "asc" } })).map((l) => l.outcome)).toEqual(["matched", "ambiguous", "ambiguous"]);
      expect(await fresh(bill.id)).toMatchObject({ status: "sent" });
    });
  });

  describe("after it was sent", () => {
    it("is cancelled only while nobody paid", async () => {
      const { b, org } = await h.signedIn();
      const bill = await invoice(org.id, 100);
      const entry = await h.db.time_entries.create({ data: { organization_id: org.id, user_id: (await h.db.users.findFirstOrThrow()).id, started_at: new Date(), invoice_id: bill.id } });
      expect(await done(b, "cancel_invoice", { invoice_id: bill.id })).toMatchObject({ status: "cancelled" });
      // The hours can be billed again, and pressing twice changes nothing.
      expect((await h.db.time_entries.findUniqueOrThrow({ where: { id: entry.id } })).invoice_id).toBeNull();
      expect(await done(b, "cancel_invoice", { invoice_id: bill.id })).toMatchObject({ status: "cancelled" });
      await refused(b, "cancel_invoice", { invoice_id: (await invoice(org.id, 100, { status: "paid", paid_amount: 100 })).id }, "cannot_cancel_paid");
      await refused(b, "cancel_invoice", { invoice_id: (await invoice(org.id, 100, { paid_amount: 40 })).id }, "invoice_holds_money");
    });

    it("gives money back with credit notes, and never more than was paid", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 500, { contact_id: id });
      await refused(b, "issue_credit_note", { invoice_id: bill.id, amount: 5 }, "invoice_not_refundable");
      await done(b, "record_payment", { invoice_id: bill.id, amount: 500 });
      expect((await refused(b, "issue_credit_note", { invoice_id: bill.id, amount: 501 }, "credit_exceeds_paid")).remaining_paid).toBe(500);
      expect(await done(b, "issue_credit_note", { invoice_id: bill.id, amount: 200, reason: "Broken", refund_method: "cash" })).toMatchObject({ refunded: false, invoice_status: "partially_refunded", remaining_paid: 300, credit_note_number: 1 });
      expect(await spend(id)).toBe(300);
      const both = await Promise.all([1, 2].map(() => act(b, "issue_credit_note", { invoice_id: bill.id, amount: 300 })));
      expect(both.map((r) => r.status).sort()).toEqual([200, 422]);
      expect(await spend(id)).toBe(0);
      expect((await done(b, "get_invoice_detail", { invoice_id: bill.id })).invoice.status).toBe("refunded");
      expect(await h.db.activity_log.count({ where: { action: "issue_credit_note" } })).toBe(2);
      // Its payments stay, and the books of the month say what is really left.
      const { id: payment } = await h.db.finance_payments.findFirstOrThrow();
      await b.del(`/api/finance/invoices/${bill.id}/payments/${payment}`).expect(422);
      expect((await b.get("/api/finance/summary").expect(200)).body.months.at(-1).income).toBe(0);
      const { lines, balance } = (await b.get(`/api/finance/statement/${id}`).expect(200)).body;
      expect(lines.map((l: Row) => l.kind).sort()).toEqual(["credit_note", "credit_note", "invoice", "payment", "refund"]);
      expect(balance).toBe(-300);
    });

    it("tells its order when all of the money went back", async () => {
      const { b } = await h.signedIn();
      const product = await chair(b);
      const order = await openOrder(b, [{ refId: product.id, qty: 1 }]);
      await walk(b, order.id, "delivered");
      const made = await shop(b, "order.createInvoice", { id: order.id });
      const bill = await h.db.finance_invoices.findFirstOrThrow({ where: { order_id: order.id } });
      expect(made).toBeTruthy();
      if (bill.status === "draft") await done(b, "send_invoice", { invoice_id: bill.id });
      await done(b, "record_payment", { invoice_id: bill.id, amount: Number(bill.total) });
      await done(b, "issue_credit_note", { invoice_id: bill.id, amount: Number(bill.total) });
      expect(await h.db.orders.findUniqueOrThrow({ where: { id: order.id } })).toMatchObject({ payment_status: "refunded" });
    });

    it("is split into parts that payments settle one by one", async () => {
      const { b, org } = await h.signedIn();
      const bill = await invoice(org.id, 1000);
      const plan = await done(b, "create_payment_plan", { invoice_id: bill.id, count: 3, frequency: "monthly" });
      expect(plan.installments.map((i: Row) => i.amount)).toEqual([333.33, 333.33, 333.34]);
      await refused(b, "create_payment_plan", { invoice_id: bill.id, count: 2 }, "plan_already_exists");
      expect(await done(b, "record_payment", { invoice_id: bill.id, amount: 333.33, plan_id: plan.plan_id })).toMatchObject({ installment_settled: { installment_index: 0 }, plan_complete: false });
      expect((await done(b, "get_invoice_detail", { invoice_id: bill.id })).plan).toMatchObject({ paid: 333.33, progress: 33, status: "active", nextAmount: 333.33 });
      // All that was left at once settles the rest.
      expect(await done(b, "record_payment", { invoice_id: bill.id, amount: 666.67, plan_id: plan.plan_id })).toMatchObject({ plan_complete: true, invoice_status: "paid" });
      expect(await h.db.finance_installments.count({ where: { status: "paid" } })).toBe(3);
      const last = await h.db.finance_payments.findFirstOrThrow({ where: { amount: 666.67 } });
      await b.del(`/api/finance/invoices/${bill.id}/payments/${last.id}`).expect(200);
      expect((await done(b, "get_invoice_detail", { invoice_id: bill.id })).plan).toMatchObject({ paid: 333.33, status: "active" });
      expect((await act(b, "create_payment_plan", { invoice_id: bill.id, count: 13 })).status).toBe(422);
      const draft = await invoice(org.id, 100, { status: "draft" });
      await refused(b, "create_payment_plan", { invoice_id: draft.id, count: 2 }, "invalid_invoice_status");
    });

    it("becomes late once, opens a case, and the last payment closes it", async () => {
      const { b, org } = await h.signedIn();
      const bill = await invoice(org.id, 300, { due_on: new Date(day(-5)) });
      await invoice(org.id, 50);
      expect(await done(b, "mark_overdue")).toEqual({ marked: 1, invoices: [bill.id] });
      expect(await done(b, "mark_overdue")).toEqual({ marked: 0, invoices: [] });
      expect(await told("invoice_overdue")).toBe(1);
      expect(await h.db.collection_cases.findUniqueOrThrow({ where: { invoice_id: bill.id } })).toMatchObject({ case_status: "pending", days_overdue: 5 });
      expect((await done(b, "get_invoice_detail", { invoice_id: bill.id })).invoice.status).toBe("overdue");
      await done(b, "record_payment", { invoice_id: bill.id, amount: 300 });
      expect(await h.db.collection_cases.findUniqueOrThrow({ where: { invoice_id: bill.id } })).toMatchObject({ case_status: "paid" });
      expect(await h.db.collection_logs.count({ where: { invoice_id: bill.id, action: "payment_received" } })).toBe(1);
    });

    it("goes to operations when nobody pays", async () => {
      const { b, org } = await h.signedIn();
      const bill = await invoice(org.id, 900, { due_on: new Date(day(-40)) });
      expect(await done(b, "escalate_to_ops", { invoice_id: bill.id, notes: "Call them" })).toMatchObject({ status: "escalated" });
      const intake = await h.db.operations_intake.findFirstOrThrow();
      expect(intake).toMatchObject({ channel: "billing", intake_status: "pending_approval" });
      expect(Number(intake.criticality_score)).toBe(0.95);
      expect((await done(b, "ai_collection_suggestions")).suggestions).toMatchObject([{ invoice_id: bill.id, action: "escalate_to_ops", days_overdue: 40 }]);
      await refused(b, "escalate_to_ops", { invoice_id: (await invoice(org.id, 9, { status: "paid", paid_amount: 9 })).id }, "invalid_invoice_status");
    });
  });

  describe("reaching the customer", () => {
    it("is final even when a rule holds the message back", async () => {
      process.env.SEND_ENABLED = "false";
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 1000, { status: "draft", contact_id: id });
      expect(await done(b, "send_invoice", { invoice_id: bill.id })).toMatchObject({ status: "send_blocked", issued: true, delivered: false, sent_via: [] });
      expect(await done(b, "record_payment", { invoice_id: bill.id, amount: 1000 })).toMatchObject({ invoice_status: "paid" });
      const late = await invoice(org.id, 100, { overdue_at: new Date(), due_on: new Date(day(-3)) });
      expect(await done(b, "send_invoice", { invoice_id: late.id })).toMatchObject({ status: "send_blocked", invoice_status: "overdue" });
      await refused(b, "send_invoice", { invoice_id: (await invoice(org.id, 5, { status: "void" })).id }, "invalid_invoice_status");
    });

    it("arrives with a link to its PDF, and says so when the network refused it", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "sendgrid");
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 1000, { status: "draft", contact_id: id });
      const calls = says();
      const sent = await done(b, "send_invoice", { invoice_id: bill.id, channels: ["sendgrid"] });
      expect(sent).toMatchObject({ status: "sent", delivered: true, sent_via: ["sendgrid"], invoice_status: "sent" });
      expect(JSON.stringify(calls[0].body)).toContain(`/api/public/invoice/${bill.id}/pdf?until=`);
      jest.restoreAllMocks();
      // The address opens for anybody who has it, and only as it was given.
      const visitor = await h.browser();
      const { pathname, search } = new URL(sent.pdf_url);
      const pdf = await visitor.get(pathname + search).buffer(true).parse((res, done) => { const all: Buffer[] = []; res.on("data", (c: Buffer) => all.push(c)); res.on("end", () => done(null, Buffer.concat(all))); }).expect(200);
      expect(pdf.headers["content-type"]).toContain("application/pdf");
      expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
      await visitor.get(pathname).expect(404);
      await visitor.get(pathname + search.replace("mark=", "mark=0")).expect(404);
      await visitor.get(pathname + search.replace(/until=\d/, "until=9")).expect(404);

      const other = await invoice(org.id, 20, { status: "draft", contact_id: (await customer(org.id, { name: "Two", email: "two@example.com", phone: null })).id });
      says(null);
      jest.spyOn(global, "fetch").mockRejectedValue(new Error("down"));
      expect(await done(b, "send_invoice", { invoice_id: other.id, channels: ["sendgrid"] })).toMatchObject({ status: "send_failed", issued: false, invoice_status: "send_failed" });
      // It is still a draft, so it can be corrected.
      expect(await done(b, "update_invoice", { invoice_id: other.id, notes: "Again" })).toMatchObject({ status: "updated" });
    });

    it("is a PDF in both languages, long or short", async () => {
      const { b, org } = await h.signedIn();
      await b.put("/api/business-settings", { company_address: "12 شارع النيل، Cairo" }).expect(200);
      const many = Array.from({ length: 60 }, (_, i) => ({ description: `خدمة رقم ${i} for the shop, with a description that is long enough to need a second line`, quantity: 1, unit_price: 10 }));
      const bill = await invoice(org.id, 600, { items: many, customer_name: "شركة النيل Trading", notes: "شكرًا", discount: 10, reference_number: "PO-9" });
      for (const lang of ["ar", "en"]) {
        const res = await b.get(`/api/finance/invoices/${bill.id}/pdf?lang=${lang}`).buffer(true).parse((r, done) => { const all: Buffer[] = []; r.on("data", (c: Buffer) => all.push(c)); r.on("end", () => done(null, Buffer.concat(all))); }).expect(200);
        expect((res.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
        expect((res.body as Buffer).length).toBeGreaterThan(5000);
      }
    });

    it("is reminded of with a tone that fits, once in three days", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "sendgrid");
      says();
      const { id } = await customer(org.id);
      const bill = await invoice(org.id, 200, { contact_id: id, due_on: new Date(day(-5)) });
      await done(b, "mark_overdue");
      await h.db.collection_cases.updateMany({ data: { risk_score: 80 } });
      const channels = ["sendgrid"];
      expect(await done(b, "send_reminder", { invoice_id: bill.id, channels })).toMatchObject({ status: "reminder_sent", tone_used: "urgent", sent_via: channels });
      expect(await done(b, "send_reminder", { invoice_id: bill.id, channels })).toMatchObject({ status: "deferred", deferred_reason: "cadence", next_eligible_at: expect.any(String) });
      await h.db.collection_logs.updateMany({ data: { created_at: new Date(Date.now() - 4 * 86_400_000) } });
      await h.db.collection_cases.updateMany({ data: { risk_score: 50, case_status: "disputed" } });
      expect(await done(b, "send_reminder", { invoice_id: bill.id, channels })).toMatchObject({ status: "deferred", deferred_reason: "disputed" });
      await refused(b, "send_reminder", { invoice_id: (await invoice(org.id, 5, { status: "draft" })).id }, "invalid_invoice_status");
    });

    it("writes to nobody by itself until that is switched on", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "whatsapp");
      const calls = says();
      const { id } = await customer(org.id);
      await invoice(org.id, 200, { contact_id: id, due_on: new Date(day(-5)) });
      const reminders = h.app.get(RemindersService);
      await reminders.run();
      expect(calls).toHaveLength(0);
      await b.put("/api/business-settings", { finance_auto_remind: true }).expect(200);
      await reminders.run();
      await reminders.run();
      expect(calls).toHaveLength(1);
      // Who promised to pay is left alone.
      await h.db.collection_logs.deleteMany();
      await h.db.collection_cases.updateMany({ data: { promise_status: "active" } });
      await reminders.run();
      expect(calls).toHaveLength(1);
    });
  });

  describe("the books", () => {
    it("know the days, the ages and the best customers", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      await invoice(org.id, 1000, { due_on: new Date(day(-45)) });
      await invoice(org.id, 100, { due_on: new Date(day(-100)), paid_amount: 40 });
      await invoice(org.id, 3000, { status: "paid", paid_amount: 3000, contact_id: id, issued_on: new Date(day(-12)), paid_on: new Date(day(-2)) });
      await h.db.finance_payments.create({ data: { organization_id: org.id, invoice_id: (await h.db.finance_invoices.findFirstOrThrow({ where: { status: "paid" } })).id, amount: 3000, currency: "USD", paid_on: new Date(day()), method: "bank" } });
      expect(await done(b, "get_financial_kpis")).toMatchObject({ dso_days: 10, outstanding: 1060, aging: { d0_30: 0, d31_60: 1000, d61_90: 0, d90_plus: 60 }, collection_rate: 0.7389 });
      const report = await done(b, "get_revenue_report", { period: "month" });
      expect(report).toMatchObject({ total_income: 3000, refunded: 0, net_income: 3000, by_client: [{ customer_id: id, amount: 3000 }] });
      expect((await done(b, "get_revenue_report", { date_range: { from: "2020-01-01", to: "2020-12-31" } })).total_income).toBe(0);
      const ahead = await done(b, "forecast_cashflow", { horizon_days: 90 });
      expect(ahead.scenarios).toEqual({ best: 954, likely: 742, worst: 424 });
      expect(ahead.projected_balance.map((p: Row) => p.days)).toEqual([30, 60, 90]);
    });

    it("list every movement, newest first", async () => {
      const { b, org } = await h.signedIn();
      const spent = await done(b, "record_expense", { amount: 250.5, category: "software", vendor: "Figma", payment_method: "card" });
      expect(spent).toMatchObject({ category: "software", amount: 250.5, expense_id: expect.any(String) });
      await refused(b, "record_expense", { amount: 0 }, "invalid_amount");
      const bill = await invoice(org.id, 80, { number: 5 });
      await done(b, "record_payment", { invoice_id: bill.id, amount: 80, payment_date: day(-1) });
      await done(b, "issue_credit_note", { invoice_id: bill.id, amount: 30 });
      const { lines } = (await b.get("/api/finance/ledger").expect(200)).body;
      expect(lines.map((l: Row) => [l.type, l.amount, l.who, l.reference])).toEqual([["credit_note", 30, "Acme", "#5"], ["expense", 250.5, "Figma", null], ["income", 80, "Acme", "#5"]]);
    });

    it("notice doubles and strange totals", async () => {
      const { b, org } = await h.signedIn();
      for (const [number, total] of [[1, 10], [2, 10], [3, 12], [4, 14], [5, 900]] as const) await invoice(org.id, total, { number });
      const { anomalies } = await done(b, "detect_finance_anomaly");
      expect(anomalies.map((a: Row) => [a.type, a.number, a.twin ?? null])).toEqual([["duplicate", 2, 1], ["unusual_amount", 5, null]]);
      expect((await done(b, "create_invoice", { customer_name: "A", items })).anomaly_flags).toHaveLength(2);
    });

    it("repeat a bill, and say so when one could not be made", async () => {
      const { b, org } = await h.signedIn();
      const { id } = await customer(org.id);
      const made = await done(b, "create_recurring_invoice", { customer_id: id, interval: "monthly", start_date: day(), tax_rate: 0, items: [{ description: "Retainer", quantity: 1, unit_price: 900 }] });
      expect(made).toMatchObject({ interval: "monthly", next_run: day(), auto_send: false });
      expect((await done(b, "get_financial_kpis")).mrr).toBe(900);
      await h.db.crm_contacts.update({ where: { id }, data: { credit_limit: 100 } });
      const reminders = h.app.get(RemindersService);
      await reminders.run();
      await reminders.run();
      expect(await h.db.finance_invoices.count()).toBe(0);
      expect(await told("invoice_recurring_failed")).toBe(1);
      expect((await h.db.finance_recurring.findFirstOrThrow()).last_error).toContain("credit limit");
      await h.db.crm_contacts.update({ where: { id }, data: { credit_limit: null } });
      await reminders.run();
      await reminders.run();
      expect(await h.db.finance_invoices.findMany()).toMatchObject([{ status: "draft", contact_id: id }]);
      expect((await h.db.finance_recurring.findFirstOrThrow()).last_error).toBeNull();
    });
  });

  describe("the assistant", () => {
    it("talks about the real books, and is quiet about its own failure", async () => {
      const { b, org } = await h.signedIn();
      await invoice(org.id, 1000, { due_on: new Date(day(-3)), customer_name: "Slow Co" });
      const calls = says({ insights: ["Revenue up"], recommendations: ["Chase overdue"], revenue_forecast: "flat", kpis: [] });
      expect(await done(b, "analyze_finances")).toMatchObject({ insights: ["Revenue up"], recommendations: ["Chase overdue"], ai_failure: false });
      expect(JSON.stringify(calls[0].body)).toContain("Slow Co");
      jest.restoreAllMocks();
      says("A quiet month.");
      expect(await done(b, "generate_summary", { report_type: "yearly", language: "ar" })).toMatchObject({ summary: "A quiet month.", key_metrics: { outstanding: 1000 }, date_range: { from: `${day().slice(0, 4)}-01-01` } });
      jest.restoreAllMocks();
      says(null);
      expect(await done(b, "analyze_finances")).toMatchObject({ insights: [], ai_failure: true });
    });

    it("drafts lines without saving them, and adds them up itself", async () => {
      const { b } = await h.signedIn();
      await refused(b, "generate_invoice", { items: " " }, "VALIDATION");
      says({ invoice_text: "For the work", total_amount: 5, smart_notes: "Net 14", line_items: [{ description: "Design", quantity: 2, unit_price: 150 }, { description: "", quantity: 1, unit_price: 9 }, "junk", { description: "Host", quantity: "1", unit_price: "50" }] });
      expect(await done(b, "generate_invoice", { items: "two days of design and hosting", customer_name: "Acme" })).toMatchObject({ total_amount: 350, smart_notes: "Net 14", line_items: [{ description: "Design" }, { description: "Host", quantity: 1, unit_price: 50 }] });
      expect(await h.db.finance_invoices.count()).toBe(0);
    });
  });
});
