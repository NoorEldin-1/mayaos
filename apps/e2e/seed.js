// Runs inside the API container; everything here is made up.
const { PrismaClient } = require("@prisma/client");
const { hashSync } = require("bcryptjs");

const db = new PrismaClient();
const hours = (n) => new Date(Date.now() + n * 3_600_000);

async function main() {
  const user = await db.users.create({
    data: { name: "Test Owner", email: "owner@example.com", password: hashSync("correct-horse", 6), email_verified_at: new Date(), isSuperAdmin: true, show_welcome_screen: false },
  });
  const org = await db.organizations.create({ data: { name: "Test Studio" } });
  await db.user_organizations.create({ data: { user_id: user.id, organization_id: org.id, role: "SUPERADMIN" } });
  const card = (id, identifier, name) => db.integrations.create({ data: { id, identifier, name, username: name, organization_id: org.id, provider_identifier: id } });
  await card("ctestfacebook", "facebook", "Test Page");
  await card("ctestinstagram", "instagram", "test.studio");
  await card("ctestmessenger", "messenger", "Test Page");
  const post = (id, integration_id, state, at, content) => db.posts.create({ data: { id, organization_id: org.id, integration_id, state, content, published_at: at } });
  await post("ctestpost1", "ctestfacebook", "PUBLISHED", hours(-30), "A post that is already out");
  await post("ctestpost2", "ctestinstagram", "QUEUE", hours(20), "بوست مجدول لبكرة");
  await post("ctestpost3", "ctestinstagram", "DRAFT", hours(44), "A draft");
  await db.notifications.create({ data: { user_id: user.id, organization_id: org.id, content: "Your post was published." } });
  await db.conversations.create({
    data: {
      organization_id: org.id, integration_id: "ctestmessenger", channel: "messenger", contact_id: "1", contact_name: "Test Customer", unread_count: 1,
      last_message_at: hours(-1), last_message_preview: "Hello", window_expires_at: hours(20),
      messages: { create: { organization_id: org.id, direction: "in", body: "Hello, is this available?", status: "received", sent_at: hours(-1) } },
    },
  });
  await business(org, user);
  await heavy();
}

/** An empty workspace for each heavy test file: an admin, an ordinary member, two channels and one message. */
async function heavy() {
  const password = hashSync("correct-horse", 6);
  for (const key of ["sell", "stock", "money", "people", "care", "web", "robots", "flows", "repute", "office", "mini", "odd", "clumsy", "fuzz", "monkey", "grow", "cash", "buy", "crew", "hands", "desk", "deed", "line", "chief", "market", "chat", "boss", "squad", "books", "voice", "stuck", "safe", "hunt", "sheet", "depot", "till", "talk", "hub", "trade", "meet", "aid", "clock", "plan", "helm", "site", "law", "guard", "blank", "trip", "rebrand", "scenes", "bare", "bulk"]) {
    const org = await db.organizations.create({ data: { name: `Studio ${key}`, ...(key === "law" ? { subscription_tier: "PRO" } : key === "guard" ? { subscription_tier: "ULTIMATE", industry: "Coffee" } : {}) } });
    for (const [email, name, role] of [[key, `Admin ${key}`, "ADMIN"], [`${key}-staff`, `Member ${key}`, "USER"], ...(key === "till" ? [["till-manager", "Manager till", "MANAGER"]] : []), ...(key === "hub" || key === "trip" ? [[`${key}-manager`, `Manager ${key}`, "MANAGER"]] : [])]) {
      const user = await db.users.create({ data: { name, email: `${email}@example.com`, password, email_verified_at: new Date(), show_welcome_screen: false, isSuperAdmin: email === "boss" } });
      await db.user_organizations.create({ data: { user_id: user.id, organization_id: org.id, role } });
    }
    if (key !== "office") await db.business_settings.create({ data: { organization_id: org.id, currency: "EGP", tax_rate: 14, timezone: "Africa/Cairo", ...(key === "law" ? { country: "Saudi Arabia" } : {}) } });
    const card = (identifier, provider) => db.integrations.create({ data: { id: `c${key}${identifier}`, identifier, name: `Page ${key}`, username: key, organization_id: org.id, provider_identifier: provider } });
    const page = await card("facebook", `fb-${key}`);
    if (key === "bulk") {
      await db.crm_deals.createMany({ data: Array.from({ length: 500 }, (_, i) => ({ organization_id: org.id, title: `Bulk deal ${i}`, value: 100 + i, stage: ["new", "qualified", "proposal", "negotiation"][i % 4] })) });
      await db.support_tickets.createMany({ data: Array.from({ length: 300 }, (_, i) => ({ organization_id: org.id, number: i + 1, subject: `Bulk ticket ${i}`, contact_name: "Bulk", due_at: hours(i - 20) })) });
    }
    if (key === "market") {
      for (const [n, likes] of [[1, 40], [2, 5], [3, 8], [4, 0], [5, 12]]) {
        await db.posts.create({ data: { id: `cmarketpost${n}`, organization_id: org.id, integration_id: page.id, state: "PUBLISHED", content: `Market post ${n}`, published_at: hours(-24 * n), metric: { create: { likes, reach: 100 * n } } } });
      }
      await db.posts.create({ data: { id: "cmarketfailed", organization_id: org.id, integration_id: page.id, state: "ERROR", content: "Never went out", error: "The page refused it" } });
    }
    if (key === "plan" || key === "trip") {
      await db.workspace_prompts.create({
        data: {
          organization_id: org.id, version: 1, system_marketing: "You write for a coffee house.", brand_voice_block: "Warm and short.", cta_library: ["Visit us"], caption_templates: { instagram: { template: "Hook, story, invitation" } },
          content_pillars: [{ id: "beans", name: "Beans", description: "Where they come from", frequency_weight: 0.4 }, { id: "baristas", name: "Baristas", frequency_weight: 0.3 }, { id: "guests", name: "Guests", frequency_weight: 0.3 }],
          content_formats: [{ name: "Single Image", weight: 0.7 }, { name: "Carousel", weight: 0.3 }], visual_styles: [{ id: "warm", name: "Warm light", description: "Morning sun" }],
        },
      });
    }
    const whatsapp = await card("whatsapp", `wa-${key}`);
    const mona = await db.conversations.create({
      data: {
        organization_id: org.id, integration_id: whatsapp.id, channel: "whatsapp", contact_id: "201055500011", contact_name: "Mona Adel", last_message_at: hours(-1), last_message_preview: "The delivery was late again", window_expires_at: hours(20),
        messages: { create: { organization_id: org.id, direction: "in", type: "text", body: "The delivery was late again, please help", status: "received", sent_at: hours(-1) } },
      },
    });
    if (key === "hub" || key === "helm") await approvals({ organization_id: org.id }, mona.id);
    if (key === "trip") {
      // Their keys are made up; fake-net.js leads what is sent with them to fake-ai.js.
      const { encryptString } = require("/app/apps/api/dist/common/crypto");
      const access_token = encryptString("test");
      await db.integrations.update({ where: { id: page.id }, data: { access_token, additional_settings: { pages: [{ id: "trippage", name: "Page trip", access_token: "test" }], selected_page_id: "trippage" } } });
      await db.integrations.update({ where: { id: whatsapp.id }, data: { access_token, provider_identifier: "tripline" } });
      await db.account_averages.create({ data: { organization_id: org.id, account_key: "facebook:trippage", platform: "facebook", avg_reach: 100, avg_points: 10 } });
    }
    if (key === "clock") await calendar({ organization_id: org.id });
  }
}

/** What the AI suggested and may not do alone, and one step that failed. */
async function approvals(own, conversation_id) {
  const { id: message_id } = await db.messages.findFirst({ where: { conversation_id } });
  const intake = (data) => db.operations_intake.create({ data: { ...own, intake_status: "pending_approval", channel: "whatsapp", source_type: "per_message", confidence_score: 0.9, ...data } });
  const task = (title, more = {}) => ({ type: "create_task", parameters: { title }, ...more });
  await intake({ conversation_id, message_id, criticality_score: 0.9, pending_reason: "criticality", tag: "existing_customer", ai_suggested_actions: [task("Call Mona about the late delivery"), { type: "notify", parameters: { message: "A customer is upset" } }] });
  await intake({ conversation_id, criticality_score: 0.3, confidence_score: 0.4, pending_reason: "low_confidence", ai_suggested_actions: [task("Offer a discount")] });
  await intake({ criticality_score: 0.8, pending_reason: "criticality", channel: "billing", subject: "Invoice #7 of Acme is 31 days late", link: "/finance", ai_suggested_actions: [{ type: "notify", parameters: { content: "Invoice #7 of Acme is 31 days late" } }] });
  await intake({ intake_status: "auto_executed", criticality_score: 0.1, subject: "Asks for the price list", ai_suggested_actions: [task("Send the price list")], executed_actions: [task("Send the price list", { status: "failed", detail: "x", last_error_class: "transient" })] });
  await db.governance_logs.createMany({ data: ["HUB_DISABLED", "HUB_DISABLED", "DUPLICATE_MESSAGE"].map((reason_code) => ({ ...own, action: "blocked", decision: "blocked", reason_code })) });
}

/** A Google calendar that lost its keys, with what was read from it before. */
async function calendar(own) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const at = (day, hour, minute = 0) => new Date(Date.parse(`${today}T00:00:00Z`) + day * 86_400_000 + (hour * 60 + minute) * 60_000);
  const admin = await db.users.findFirst({ where: { email: "clock@example.com" } });
  const connection = await db.calendar_connections.create({ data: { ...own, provider: "google", external_calendar_id: "primary", calendar_name: "Studio", primary_email: "studio@example.com", connected_by: admin.id, connected_at: hours(-48), last_synced_at: hours(-2), sync_status: "auth_failed", last_sync_error: "The connection was taken back." } });
  const event = (external_id, title, event_type, start_at, end_at, more = {}) => db.time_events.create({ data: { ...own, connection_id: connection.id, provider: "google", external_id, title, event_type, start_at, end_at, timezone: "Africa/Cairo", ...more } });
  const team = await event("ev-team", "Meet the team", "meeting", at(0, 9), at(0, 10), { location: "Main room" });
  const menu = await event("ev-menu", "Design the new menu", "deep_work", at(0, 9, 30), at(0, 11));
  await event("ev-last", "Call the landlord", "meeting", at(-7, 9), at(-7, 11));
  await event("ev-tea", "مراجعة المبيعات", "admin", at(1, 9), at(1, 10), { recurrence_rule: "FREQ=WEEKLY" });
  await db.reschedule_proposals.create({ data: { ...own, run_id: "seed", week_start: at(0, 0), issue_type: "hard_conflict", severity: "high", affected_event_ids: [team.id, menu.id], reasoning: "These overlap. Move one of them by hand.", confidence: 0.6, expires_at: hours(72), recommendation: { action: "move", target_event_id: team.id, proposed_start_at: null, proposed_end_at: null } } });
  const ali = await db.hr_employees.create({ data: { ...own, name: "Ali Hassan", department: "Shop" } });
  await db.work_tasks.create({ data: { ...own, title: "Order the cups", priority: "urgent", due_at: at(0, 12), employee_id: ali.id } });
  await db.work_tasks.create({ data: { ...own, title: "Count the chairs", due_at: at(0, 13), assignee_id: admin.id } });
  await db.meetings.create({ data: { ...own, external_id: "scheduled-clock", title: "Talk to the supplier", status: "scheduled", started_at: at(0, 14), ended_at: at(0, 15) } });
  const lease = await db.legal_documents.create({ data: { ...own, title: "Lease", content: "The lease of the studio" } });
  await db.legal_obligations.create({ data: { ...own, document_id: lease.id, title: "Renew the licence", due_on: at(0, 0) } });
}

/** A little of everything, so that no section is shown empty. */
async function business(org, user) {
  const own = { organization_id: org.id };
  const day = (n) => new Date(`${hours(n * 24).toISOString().slice(0, 10)}T00:00:00.000Z`);
  await db.business_settings.create({ data: { ...own, currency: "EGP", tax_rate: 14, timezone: "Africa/Cairo", about: "A coffee roaster", slug: "smoketest", help_enabled: true, call_enabled: true, booking_minutes: 30, review_enabled: true, review_links: { google: "https://g.page/r/x/review", facebook: "https://facebook.com/nile/reviews" }, business_info: { type: "CafeOrCoffeeShop", city: "Cairo" } } });
  const month = new Date().toISOString().slice(0, 7);
  await db.knowledge_documents.create({ data: { ...own, title: "Return policy", type: "policy", body: "Bags that were not opened can be returned within 14 days.", status: "indexed", chunks_count: 1 } });
  await db.knowledge_files.createMany({ data: [
    { ...own, title: "قائمة أسعار القهوة المختصة للمكاتب والمطاعم.pdf", original_name: "prices.pdf", kind: "pdf", size: 340000, path: "none.pdf", status: "indexed", chunks_count: 12, char_count: 15000 },
    { ...own, title: "scan-of-an-old-contract-with-a-very-long-name-2026-final-version.png", original_name: "scan.png", kind: "image", size: 900000, path: "none.png", status: "failed", error: "No text was found in this file." },
  ] });
  await db.business_goals.createMany({ data: [{ ...own, month, metric: "new_contacts", target: 40 }, { ...own, month, metric: "income", target: 100000 }] });
  await db.agent_memos.createMany({ data: [{ ...own, user_id: user.id, kind: "prompt", text: "مين العملاء اللي عليهم فلوس؟", shared: true }, { ...own, user_id: user.id, kind: "note", text: "We close on Fridays" }] });
  await db.appointments.create({ data: { ...own, name: "منى السيد", phone: "+20 100 333 4444", topic: "تجربة القهوة في المكتب", starts_at: hours(20), ends_at: hours(20.5) } });
  await db.competitors.create({ data: { ...own, name: "Delta Coffee", website: "https://example.org", rating: 4.2, reviews: 310, site_score: 61, local_score: 40, checked_at: hours(-30) } });
  await db.site_monitors.create({ data: { ...own, url: "https://example.com/", score: 68, checked_at: hours(-3), history: [12, 11, 10, 9, 8].map((n) => ({ day: day(-n).toISOString().slice(0, 10), score: 80 - n })) } });
  const sara = await db.crm_contacts.create({ data: { ...own, name: "سارة محمود", company: "Nile Studio", email: "sara@example.com", phone: "+20 100 000 0000", source: "website" } });
  await db.crm_contacts.create({ data: { ...own, name: "Omar Ali", status: "customer" } });
  for (const [title, stage, value] of [["Office coffee plan", "new", 12000], ["Opening event for a hundred and twenty people downtown", "proposal", 45500], ["توريد شهري للمكتب", "won", 8000]]) {
    await db.crm_deals.create({ data: { ...own, title, stage, value, contact_id: sara.id, expected_close: day(20), closed_at: stage === "won" ? new Date() : null } });
  }
  const ali = await db.hr_employees.create({ data: { ...own, name: "Ali Hassan", job_title: "Barista", department: "Shop", salary: 9000, user_id: user.id, start_date: day(-300), onboarding: [{ title: "Sign the contract", done: true }, { title: "استلام الزي", done: false }] } });
  await db.hr_employees.create({ data: { ...own, name: "منى السيد", job_title: "محاسبة", department: "الإدارة", salary: 14000 } });
  await db.hr_leaves.create({ data: { ...own, employee_id: ali.id, kind: "annual", from_date: day(3), to_date: day(5), reason: "Family trip" } });
  const job = await db.hr_jobs.create({ data: { ...own, title: "Shop manager", department: "Shop", description: "Runs the shop", published: true, slug: "smokejob" } });
  await db.hr_candidates.create({ data: { ...own, job_id: job.id, name: "Laila Samir", resume: "Five years in retail", source: "page", link: "https://example.com/cv" } });
  const nile = await db.time_projects.create({ data: { ...own, name: "Nile Studio", budget_hours: 20, rate: 300 } });
  await db.hr_attendance.create({ data: { ...own, employee_id: ali.id, day: day(0), in_at: hours(-3), late_minutes: 12 } });
  await db.hr_payslips.create({ data: { ...own, employee_id: ali.id, month: day(0).toISOString().slice(0, 7), base: 9000, lines: [{ kind: "bonus", label: "موسم رمضان", amount: 500 }], net: 9500 } });
  await db.hr_papers.create({ data: { ...own, employee_id: ali.id, title: "Health certificate", number: "A-120", expires_on: day(12) } });
  await db.hr_appraisals.create({ data: { ...own, employee_id: ali.id, period: "2026", scores: { quality: 5, speed: 4, teamwork: 4, initiative: 3 }, good: "Careful with every cup", goals: "Train two people", shared: true } });
  await db.time_shifts.create({ data: { ...own, employee_id: ali.id, starts_at: hours(1), ends_at: hours(7) } });
  await db.time_entries.create({ data: { ...own, user_id: user.id, description: "Design the menu", project: "Nile Studio", project_id: nile.id, billable: true, started_at: hours(-5), ended_at: hours(-3) } });
  await db.work_tasks.create({ data: { ...own, title: "Call the supplier", assignee_id: user.id, due_at: hours(-2), priority: "high" } });
  const main = await db.warehouses.create({ data: { ...own, name: "Main", code: "WH1" } });
  const zone = await db.warehouse_zones.create({ data: { ...own, warehouse_id: main.id, name: "General storage" } });
  await db.warehouse_bins.create({ data: { ...own, warehouse_id: main.id, zone_id: zone.id, code: "WH1-A1", capacity: 0 } });
  const beans = await db.products.create({ data: { ...own, name: "Arabica beans 1 kg", sku: "GEN-0001", price: 650, cost: 400, low_stock_at: 10 } });
  await db.catalog_skus.create({ data: { ...own, sku: beans.sku, sku_key: "gen-0001", owner_type: "product", owner_id: beans.id } });
  await db.inventory.create({ data: { ...own, product_id: beans.id, reorder_point: 10, reserved_quantity: 2 } });
  const training = await db.products.create({ data: { ...own, name: "تدريب باريستا", kind: "service", service_type: "onsite", service_cat: "offline", price: 3000 } });
  await db.stock_moves.create({ data: { ...own, product_id: beans.id, warehouse_id: main.id, quantity: 8, reason: "purchase" } });
  const order = async (n, product, line_kind, qty, price, extra, line) => {
    const sums = { subtotal: qty * price, tax: qty * price * 0.14, total: qty * price * 1.14 };
    const { id } = await db.orders.create({ data: { ...own, order_number: `SO-2026-0000${n}`, contact_id: sara.id, customer_name: sara.name, currency: "EGP", tax_rate: 14, ...sums, ...extra } });
    await db.order_lines.create({ data: { ...own, order_id: id, item_type: line_kind === "service" ? "service" : "product", product_id: product.id, sku: product.sku, name: product.name, line_kind, qty, unit_price: price, tax_rate: 14, net: sums.subtotal, tax: sums.tax, gross: sums.total, ...line } });
    await db.order_events.create({ data: { ...own, order_id: id, entry_type: "status", to_status: extra.status, via: "system", user_name: user.name, note: "Order placed" } });
  };
  await order(1, beans, "physical", 2, 650, { status: "new", customer_address: "12 Nile St, Cairo" }, { qty_reserved: 2, warehouse_id: main.id });
  await order(2, training, "service", 1, 3000, { status: "requested", kind: "service" }, { job_status: "requested", duration_min: 120 });
  const invoice = (number, status, extra) => db.finance_invoices.create({ data: { ...own, number, status, contact_id: sara.id, customer_name: "Nile Studio", currency: "EGP", items: [{ description: "Coffee supply", quantity: 2, unit_price: 5000 }], subtotal: 10000, tax_rate: 14, tax: 1400, total: 11400, issued_on: day(-40), due_on: day(-10), ...extra } });
  await invoice(1, "sent", {});
  const paid = await invoice(2, "paid", { paid_on: day(-15), paid_amount: 11400, slug: "smokeinvoice" });
  await db.finance_payments.create({ data: { ...own, invoice_id: paid.id, amount: 11400, currency: "EGP", paid_on: day(-15), method: "bank" } });
  const quote = (number, status, extra) => db.sales_quotes.create({ data: { ...own, number, status, title: "Monthly coffee supply", contact_id: sara.id, customer_name: sara.name, currency: "EGP", items: [{ description: "Beans, roasted every week", quantity: 10, unit_price: 650 }], subtotal: 6500, tax_rate: 14, tax: 910, total: 7410, valid_until: day(10), ...extra } });
  await quote(1, "sent", { slug: "smokequote" });
  await quote(2, "declined", { slug: "smokequote2", decided_at: hours(-5), decline_reason: "السعر أعلى من المتوقع" });
  await db.finance_recurring.create({ data: { ...own, kind: "expense", title: "Shop rent", category: "Rent", amount: 7000, every: "month", next_on: day(9), anchor_day: 1 } });
  await db.finance_budgets.create({ data: { ...own, category: "Ads", amount: 1000 } });
  const roaster = await db.suppliers.create({ data: { ...own, name: "محمصة النيل", phone: "+20 122 000 0000" } });
  await db.purchase_orders.create({ data: { ...own, number: 1, supplier_id: roaster.id, status: "ordered", expected_on: day(-1), items: [{ product_id: beans.id, name: beans.name, quantity: 20, cost: 400, received: 5 }], total: 8000, receipts: 1 } });
  await db.finance_expenses.create({ data: { ...own, spent_on: day(-12), category: "Rent", vendor: "Building", amount: 7000 } });
  await db.bank_transactions.create({ data: { ...own, booked_on: day(-1), description: "TRANSFER NILE STUDIO", amount: 11400, fingerprint: "1" } });
  await db.legal_documents.create({ data: { ...own, title: "Supply agreement", kind: "service", party: "Nile Studio", content: "1. The supplier delivers every month.", status: "active", ends_on: day(20) } }).then(async (d) => {
    await db.legal_versions.create({ data: { ...own, document_id: d.id, number: 1, content: "1. The supplier delivers every week.", user_id: user.id } });
    await db.legal_obligations.create({ data: { ...own, document_id: d.id, title: "دفع القسط الأول", due_on: day(4) } });
  });
  await db.legal_documents.create({ data: { ...own, title: "Confidentiality agreement", kind: "nda", party: "Nile Studio", content: "1. Both parties keep secrets.\n2. This lasts two years.", slug: "smokecontract", sent_at: hours(-20) } });
  await db.legal_templates.create({ data: { ...own, title: "Service agreement", kind: "service", content: "Between us and {{customer}} for {{price}}." } });
  await db.support_macros.create({ data: { ...own, title: "Delivery time", body: "Hello {{name}}, delivery takes two days." } });
  await db.support_searches.create({ data: { ...own, query: "سياسة الاسترجاع", count: 4 } });
  await db.support_tickets.create({ data: { ...own, number: 2, subject: "Wrong beans", channel: "manual", contact_name: "Hany", status: "solved", solved_at: hours(-2), first_reply_at: hours(-3), created_at: hours(-4), assignee_id: user.id, tags: ["order", "beans"], rate_slug: "smokerate" } });
  await db.support_tickets.create({ data: { ...own, number: 3, subject: "Cold coffee", channel: "manual", contact_name: "Dina", status: "solved", solved_at: hours(-2), first_reply_at: hours(-3), created_at: hours(-4), assignee_id: user.id, tags: ["order"], rating: 3, rating_note: "الرد كان سريع", rated_at: hours(-1) } });
  await db.support_tickets.create({ data: { ...own, number: 1, subject: "Where is my order?", channel: "help", contact_name: "Sara", due_at: hours(-1) } }).then((t) => db.support_messages.create({ data: { ...own, ticket_id: t.id, author: "customer", body: "It should have arrived yesterday." } }));
  await db.support_articles.create({ data: { ...own, title: "How long does delivery take?", body: "Two days inside Cairo.", published: true } });
  await db.calls.create({ data: { ...own, token_hash: "x", caller_name: "Omar", phone: "+201000000001", status: "ended", outcome: "lead", score: 80, missing: "هل يوجد توصيل يوم الجمعة؟", ended_at: hours(0), summary: "Asked about monthly supply.", transcript: [{ from: "agent", text: "Welcome" }, { from: "caller", text: "I want coffee every month" }] } });
  const checks = [["seo", "https", true, 12], ["seo", "title", true, 14], ["seo", "description", false, 12], ["local", "phone", true, 25], ["local", "map", false, 15]].map(([group, key, ok, weight]) => ({ group, key, ok, weight }));
  await db.site_audits.create({ data: { ...own, url: "https://example.com/", score: 68, seo_score: 70, local_score: 63, checks, profile: { business: "A coffee roaster", category: "Coffee", audience: "Offices", improvements: ["Add a description"] } } });
  await db.google_scores.create({ data: { ...own, url: "https://example.com/", total: 41, parts: { reviews: { weight: 35, score: 40, average: 3.5, count: 2, replied: 50 }, seo: { weight: 25, score: 70 }, profile: { weight: 25, score: 11, missing: ["photos", "posts"] }, local: { weight: 15, score: 63 }, failed: ["description", "map"] } } });
  await db.site_pages.create({ data: { ...own, slug: "smoketest", title: "Nile Coffee", published: true, content: { description: "Coffee for offices", color: "green", products: true, faq: [{ q: "Do you deliver?", a: "Every morning." }], tagline: "Fresh coffee for offices", cta: "Ask for a sample", form: true, language: "en", sections: [{ heading: "What we do", body: "We roast every week.", items: ["Beans", "Machines", "Training"] }] } } });
  const auto = await db.automations.create({ data: { ...own, name: "Reply to price questions", trigger: "message.received", config: { contains: "price" }, steps: [{ type: "contact" }, { type: "notify", text: "{{name}} asked" }], active: true } });
  await db.automation_runs.create({ data: { ...own, automation_id: auto.id, status: "failed", error: "Send failed.", log: [{ type: "contact", ok: true, detail: "Sara" }, { type: "notify", ok: false, detail: "Send failed." }] } });
  const review = (author, rating, sentiment, content, topic) => db.reputation_items.create({ data: { ...own, source: "google", external_id: author, author, rating, sentiment, topic, content, posted_at: day(-3) } });
  await review("Hany", 5, "positive", "Best coffee in town", "coffee");
  await review("Dina", 2, "negative", "التوصيل اتأخر يومين ومحدش رد عليا", "التوصيل");
  await db.ai_usage.create({ data: { ...own, user_id: user.id, feature: "content", model: "gpt-4o-mini", input_tokens: 900, output_tokens: 300, cost: 0.000315 } });
  await marketing(own, user, day);
  await db.activity_log.create({ data: { ...own, user_id: user.id, action: "created", entity: "contacts", label: "Omar Ali" } });
}

/** Marketing, the AI agent of the inbox, and what the owner of the platform writes. */
async function marketing(own, user, day) {
  const campaign = await db.marketing_campaigns.create({ data: { ...own, name: "عروض رمضان", goal: "engagement", target: 200, status: "active", starts_on: day(-10), ends_on: day(20), code: "smokego", visits: 34, landing_url: "https://example.com/" } });
  await db.posts.update({ where: { id: "ctestpost1" }, data: { campaign_id: campaign.id, metric: { create: { reach: 1200, likes: 90, comments: 12, shares: 4 } } } });
  const totals = { posts: 1, measured: 1, reach: 1200, impressions: 0, likes: 90, comments: 12, shares: 4, clicks: 0, engagement: 106 };
  await db.marketing_reports.create({
    data: {
      ...own, title: "December in numbers", from_day: day(-7), to_day: day(-1), slug: "smokereport", summary: "One post did most of the work.\nPublish more in the evening.",
      data: {
        timezone: "Africa/Cairo", totals, before: { ...totals, posts: 2, reach: 900, engagement: 70 }, days: [7, 6, 5, 4, 3, 2, 1].map((n) => ({ day: day(-n).toISOString().slice(0, 10), posts: n === 2 ? 1 : 0, reach: 0, engagement: n === 2 ? 106 : 0 })),
        channels: [{ id: "x", name: "Test Page", identifier: "facebook", posts: 1, reach: 1200, engagement: 106 }], followers: [{ name: "Test Page", identifier: "facebook", now: 5400, change: 32 }],
        top: [{ id: "ctestpost1", content: "A post that is already out", channel: "Test Page", published_at: hours(-30), engagement: 106 }], best_times: [{ weekday: 1, hour: 18, posts: 5, average: 21.2 }],
      },
    },
  });
  const email = await db.email_campaigns.create({ data: { ...own, name: "Weekend offer", subject: "For {{name}}", body: "Hello {{name}}", status: "sent", campaign_id: campaign.id, finished_at: hours(-3) } });
  await db.email_sends.create({ data: { ...own, email_id: email.id, email: "sara@example.com", token: "smokeemail", status: "sent", clicks: 1 } });
  await db.email_campaigns.create({ data: { ...own, name: "رسالة العيد", subject: "كل سنة وأنت طيب", body: "أهلًا {{name}}", language: "ar" } });
  await db.operations_hub_settings.create({ data: { ...own, is_enabled: true, auto_reply_enabled: false } });
  const chat = await db.conversations.findFirst({ where: own });
  await db.conversations.update({ where: { id: chat.id }, data: { ai_draft: "Yes, it is available.", insights: { sentiment: "neutral", summary: "Asks about a product.", wants: "To buy", next_step: "Send the price", reply: "It costs 650.", labels: [], at: new Date().toISOString(), last_message_id: null } } });
  await approvals(own, chat.id);
  const decided = await db.operations_intake.create({ data: { ...own, intake_status: "executed", channel: "whatsapp", subject: "طلب استرداد مبلغ", decided_by: user.id, decided_at: hours(-1) } });
  await db.intake_decisions.create({ data: { ...own, intake_id: decided.id, decision_token: "seed", decision: "approve", decided_by: user.id, note: "العميل على حق" } });
  await db.status_days.createMany({ data: ["site", "api", "database", "queue"].flatMap((part) => [3, 2, 1].map((n) => ({ part, day: day(-n), checks: 288, failures: part === "queue" && n === 2 ? 4 : 0 }))) });
  await db.status_incidents.create({ data: { title: "Posts went out late", title_ar: "تأخر نشر المنشورات", body: "Fixed after an hour.", state: "resolved", started_at: hours(-50), resolved_at: hours(-49) } });
  await db.customer_stories.create({ data: { company: "Nile Studio", person: "Sara", role: "Owner", quote: "We answer everybody the same day now.", quote_ar: "أصبحنا نرد على الجميع في نفس اليوم.", consent: true, published: true } });
  await db.legal_sources.create({ data: { title: "قانون العمل، مدة الإخطار", country: "Egypt", kind: "employment", body: "Test text only." } });
  await db.platform_log.create({ data: { user_id: user.id, user_email: "owner@example.com", action: "updated", entity: "tenants", label: "Test Studio", details: { before: { subscription_tier: "FREE" }, after: { subscription_tier: "PRO" } } } });
}

main().finally(() => db.$disconnect());
