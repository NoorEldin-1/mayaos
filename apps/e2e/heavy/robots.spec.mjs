import { act, api, button, csvFile, day, dialog, expect, field, go, job, kpi, needs, panel, PHONE, remove, row, search, submit, sure, test, toast, walk } from "./kit.mjs";

const label = (page, text) => page.locator("label").filter({ hasText: text });
const run = (page, name) => page.locator("details").filter({ hasText: name });
const addStep = (page, name) => page.getByRole("combobox", { name: "Add a step" }).selectOption({ label: name });
const step = (page, title) => page.locator("ol > li").filter({ has: page.getByRole("heading", { name: title }) });
const save = (page) => page.locator('form button[type="submit"]').click();

/** Runs happen in the background service, so the list is asked again until they are there. */
async function ended(page, name, status) {
  await go(page, "/smart-automations#runs");
  await expect(async () => {
    await button(page, "Refresh").click();
    await expect(run(page, name).first()).toContainText(status, { timeout: 1500 });
  }).toPass({ timeout: 40_000 });
  await run(page, name).first().locator("summary").click();
  return run(page, name).first();
}

test("editor: every step, order, variables, refusals, and a run that does it all", async ({ open }) => {
  const page = await open("robots");
  await go(page, "/smart-automations");
  await button(page, "Empty automation").click();
  await label(page, "Name").locator("input").first().fill("Everything");
  await label(page, "When").getByRole("combobox").selectOption({ label: "Only when I press Run" });
  await expect(button(page, "Save")).toBeDisabled();
  await addStep(page, "Notify the admins");
  await step(page, "1. Notify the admins").getByLabel("Message", { exact: true }).fill("Finished: ");
  await step(page, "1. Notify the admins").getByRole("button", { name: "Text written by AI" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("Finished: {{ai_text}}");
  await addStep(page, "Write a text with AI");
  await page.getByLabel("What should it write?").fill("A tip about coffee");
  await button(step(page, "2. Write a text with AI"), "Move up").click();
  await expect(step(page, "1. Write a text with AI")).toBeVisible();
  await addStep(page, "Make a picture with AI");
  await page.getByLabel("Describe the picture").fill("A cup, {{ai_text}}");
  await addStep(page, "Create a post");
  await page.getByLabel("Channel").selectOption({ label: "Page robots · facebook" });
  await label(page, "Use the picture made before").getByRole("checkbox").check();
  await addStep(page, "Create a task");
  await step(page, "5. Create a task").getByLabel("Task").fill("Check the post");
  await label(page, "Assigned to").getByRole("combobox").selectOption({ label: "Member robots" });
  await label(page, "Due after (days)").locator("input").fill("2");
  await addStep(page, "Save as a contact");
  await addStep(page, "Open a ticket");
  await step(page, "7. Open a ticket").getByLabel("Subject").fill("From the automation");
  await addStep(page, "Label the conversation");
  await expect(page.getByText("This step needs a trigger that comes from a customer.")).toBeVisible();
  page.allowed.add(422);
  await save(page);
  await expect(page.locator('form [role="alert"]')).toContainText("Replying needs a trigger that comes from a customer.");
  await button(step(page, "8. Label the conversation"), "Remove step").click();
  await save(page);
  await expect(row(page, "Everything")).toContainText("On");
  await button(page, "Run now: Everything").click();
  await sure(page, "Run now");
  await toast(page, "Started. See Runs for the result.");
  const log = await ended(page, "Everything", "Done");
  for (const text of ["Written for you: A tip about coffee", "Finished: Written for you", "Draft for Page robots", "Check the post", "New lead", "#1"]) await expect(log).toContainText(text);

  await go(page, "/time#tasks");
  await expect(row(page, "Check the post")).toContainText("Member robots");
  await go(page, "/support");
  await expect(row(page, "From the automation")).toContainText("Open");
  await go(page, "/smart-automations");
  await expect(row(page, "Everything")).toContainText("1 done");
  await button(page, "Edit: Everything").click();
  await expect(step(page, "4. Create a post")).toBeVisible();
  await expect(label(page, "Use the picture made before").getByRole("checkbox")).toBeChecked();
  await button(page, "Back").click();
});

test("examples open ready to save", async ({ open }) => {
  const page = await open("robots");
  await go(page, "/smart-automations");
  for (const name of ["New customer message → lead and task", "Weekly post: picture + text", "Negative review → urgent task", "Low stock → order more", "Overdue invoice → follow up"]) {
    await page.getByRole("button", { name: new RegExp(`^${name.replace("+", "\\+")}`) }).last().click();
    await expect(label(page, "Name").locator("input").first()).toHaveValue(name);
    if (name.startsWith("Weekly")) await page.getByLabel("Channel").selectOption({ index: 1 });
    // Off, so that they do not mix with the next test.
    await label(page, "Turned on").getByRole("checkbox").uncheck();
    await save(page);
    await expect(row(page, name).first()).toContainText("Off");
  }
});

test("every trigger starts its automation", async ({ open }) => {
  const page = await open("robots");
  await go(page, "/smart-automations");
  const hourAt = (at) => String(Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Africa/Cairo" }).format(at))).padStart(2, "0");
  // The hour may change while this test runs, so the next one has an automation of its own.
  const hours = { schedule: hourAt(new Date()), "schedule next": hourAt(new Date(Date.now() + 3_600_000)) };
  const triggers = {
    "A customer writes in the inbox": "message", "A new lead arrives": "lead", "A deal is won": "deal", "A support ticket is opened": "ticket", "An order is placed": "order", "A product runs low": "stock",
    "An invoice becomes overdue": "invoice", "A contract is about to end": "contract", "A negative review arrives": "review", "At a set time": "schedule",
  };
  for (const [trigger, name] of [...Object.entries(triggers), ["At a set time", "schedule next"]]) {
    await button(page, "Empty automation").click();
    await label(page, "Name").locator("input").first().fill(`On ${name}`);
    await label(page, "When").getByRole("combobox").first().selectOption({ label: trigger });
    if (name === "message") await label(page, "Only if the message has one of these words").locator("input").fill("price, سعر");
    if (hours[name]) await label(page, "Hour").getByRole("combobox").selectOption({ label: `${hours[name]}:00` });
    await addStep(page, "Notify the admins");
    await page.getByLabel("Message", { exact: true }).fill(`${name.split(" ")[0]} from {{name}}`);
    await save(page);
    await expect(row(page, `On ${name}`)).toContainText("On");
  }
  await api(page, "PUT", "/api/business-settings", { timezone: "Africa/Cairo" });
  const contact = await api(page, "POST", "/api/records/contacts", { name: "Lead Lina" });
  await api(page, "POST", "/api/records/deals", { title: "Big deal", stage: "won", value: 5 });
  await api(page, "POST", "/api/support/tickets", { subject: "Help", contact_name: "Ticket Tamer" });
  const product = await api(page, "POST", "/api/records/products", { name: "Cups", price: 1, low_stock_at: 5 });
  await api(page, "POST", "/api/stock/moves", { product_id: product.id, quantity: 6, reason: "purchase" });
  const { order } = await act(page, "order.create", { customerId: contact.id, lines: [{ refType: "product", refId: product.id, qty: 2 }] });
  await walk(page, order.id, "shipped");
  const invoice = await api(page, "POST", "/api/records/invoices", { customer_name: "Late Layla", items: [{ description: "x", quantity: 1, unit_price: 1 }], issued_on: day(-20), due_on: day(-5) });
  await api(page, "POST", `/api/finance/invoices/${invoice.id}/status`, { status: "sent" });
  await api(page, "POST", "/api/records/documents", { title: "Lease", party: "Landlord Lotfy", content: "x", status: "active", ends_on: day(10) });
  await api(page, "POST", "/api/records/reviews", { source: "google", author: "Angry Adam", content: "Cold and late", rating: 1, posted_at: day() });
  await api(page, "POST", "/api/reputation/refresh");
  const message = (id, text) => ({ id, from: "201055500099", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } });
  job("meta-webhook", { object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "wa-robots" }, contacts: [{ wa_id: "201055500099", profile: { name: "Writer Wael" } }], messages: [message("wamid.robots1", "Good morning to you all"), message("wamid.robots2", "What is the PRICE please?")] } }] }] });
  job("reminders");
  job("automation-tick");
  const said = { message: "Writer Wael", lead: "Lead Lina", deal: "Big deal", ticket: "Ticket Tamer", order: "Lead Lina", stock: "Cups", invoice: "Late Layla", contract: "Landlord Lotfy", review: "Angry Adam", schedule: "" };
  for (const [name, who] of Object.entries(said)) await expect(await ended(page, `On ${name}`, "Done")).toContainText(`${name} from ${who}`);
  // "Good morning" has none of the words, so only one of the two messages counts.
  await expect(run(page, "On message")).toHaveCount(1);
  await expect(run(page, "On stock")).toHaveCount(1);
});

test("a failed run says why, is repeated on request, and an automation that is off stays quiet", async ({ open }) => {
  const page = await open("robots");
  await go(page, "/smart-automations");
  await button(page, "Empty automation").click();
  await label(page, "Name").locator("input").first().fill("Answer leads");
  await label(page, "When").getByRole("combobox").selectOption({ label: "A new lead arrives" });
  await addStep(page, "Reply to the customer");
  await page.getByLabel("Reply text").fill("Hello {{name}}");
  await save(page);
  await expect(row(page, "Answer leads")).toBeVisible();
  await api(page, "POST", "/api/records/contacts", { name: "No conversation" });
  const log = await ended(page, "Answer leads", "Failed");
  await expect(log).toContainText("This step needs a customer conversation");
  await button(log, "Run again").click();
  await sure(page, "Run again");
  await toast(page, "Started again from the first step.");
  await expect(async () => { await button(page, "Refresh").click(); await expect(run(page, "Answer leads").filter({ hasText: "Failed" })).toHaveCount(2, { timeout: 1500 }); }).toPass({ timeout: 30_000 });
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Automations that failed this week/ })).toContainText("2");
  await go(page, "/smart-automations");
  await button(row(page, "Answer leads"), "Turn off").click();
  await sure(page, "Turn off");
  await expect(row(page, "Answer leads")).toContainText("Off");
  await api(page, "POST", "/api/records/contacts", { name: "Quiet one" });
  await expect(await ended(page, "On lead", "Done")).toContainText("Quiet one");
  await expect(run(page, "Answer leads")).toHaveCount(2);
  await go(page, "/smart-automations");
  await remove(page, "Delete: Answer leads");
  await expect(row(page, "Answer leads")).toHaveCount(0);
});

test("an ordinary member sees automations and cannot change them", async ({ open }) => {
  const page = await open("robots-staff");
  await go(page, "/smart-automations");
  await expect(row(page, "Everything")).toBeVisible();
  await expect(button(page, "Empty automation")).toHaveCount(0);
  await expect(button(page, "Run now: Everything")).toHaveCount(0);
});

test("reputation: read the inbox, add, import, answer, advice, alarm", async ({ open }) => {
  const page = await open("repute");
  await go(page, "/reputation-intelligence");
  await expect(page.getByText("Nothing to read yet.")).toBeVisible();
  await button(page, "Read new feedback").click();
  await toast(page, "1 new messages, 1 read.");
  await expect(kpi(page, "Negative").first()).toContainText("1");
  page.allowed.add(422);
  await button(page, "Advise me").click();
  await toast(page, "There is not enough feedback yet.");
  await page.getByRole("tab", { name: "Reviews", exact: true }).click();
  await button(page, "Add a review").first().click();
  await needs(page, "What they wrote");
  await submit(page, { Where: "Facebook", "Who wrote it": "Hany", "Stars (1–5)": "7", "What they wrote": "Best coffee in town" }, { error: /5/ });
  await submit(page, { "Stars (1–5)": "5", Link: "https://example.com/review" });
  await expect(row(page, "Best coffee in town")).toContainText("5/5");
  await expect(row(page, "Best coffee in town")).toContainText("Not read");
  await button(page, "Import").click();
  await field(dialog(page), "CSV file").setInputFiles(csvFile("a,b\n1,2"));
  await submit(page, {}, { error: "needs a column named text or review" });
  const reviews = `date,author,rating,text\n${day(-1)},Dina,1,"Late, and nobody answered"\n${day(-2)},سامي,2,التوصيل متأخر جدا\n${day(-3)},Ola,3,It was fine\n,,,\n`;
  await field(dialog(page), "CSV file").setInputFiles(csvFile(reviews));
  await submit(page);
  await toast(page, "3 reviews added.");
  await button(page, "Import").click();
  await field(dialog(page), "CSV file").setInputFiles(csvFile(reviews));
  await submit(page);
  await toast(page, "0 reviews added.");
  await page.getByRole("tab", { name: "Overview" }).click();
  await button(page, "Read new feedback").click();
  await toast(page, "0 new messages, 4 read.");
  await expect(page.getByRole("alert").filter({ hasText: "Negative feedback rose sharply" })).toBeVisible();
  // 5, 1, 2 and 3 stars
  await expect(kpi(page, "Average stars")).toContainText("2.8");
  await expect(kpi(page, "Negative, no reply")).toContainText("2");
  await expect(panel(page, "What people talk about")).toContainText("3 negative");
  await button(page, "Advise me").click();
  await expect(page.getByText("Deliver on time")).toBeVisible();

  await page.getByRole("tab", { name: "Reviews", exact: true }).click();
  await page.getByRole("combobox", { name: "Mood" }).selectOption({ label: "Negative" });
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("combobox", { name: "Source" }).selectOption({ label: "Google" });
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await button(page, "Late, and nobody answered").click();
  await expect(button(page, "Copy")).toBeDisabled();
  await button(page, "Suggest a reply").click();
  await expect(page.getByLabel("Reply")).toHaveValue("Thank you Dina, we read every word.");
  await button(page, "Copy").click();
  await toast(page, "Copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Thank you Dina, we read every word.");
  await button(page, "Mark as answered").click();
  await expect(button(page, "Mark as not answered")).toBeVisible();
  await button(page, "Back").click();
  await page.getByRole("combobox", { name: "Reply" }).selectOption({ label: "Answered" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Reply" }).selectOption("");
  await button(page, "Edit Hany").click();
  await submit(page, { "Stars (1–5)": "4" });
  await expect(row(page, "Best coffee in town")).toContainText("4/5");
  await search(page, "fine");
  await remove(page, "Delete Ola");
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();

  await page.getByRole("tab", { name: "Score and alerts" }).click();
  await button(page, "Work out").click();
  await toast(page, "The score is ready.");
  const score = panel(page, "Reputation score");
  await expect(score).toContainText("71");
  await expect(score).toContainText("People like the coffee and wait too long.");
  // Nobody counted that number.
  await expect(score).not.toContainText("912");
  await button(page, "Work out").click();
  await toast(page, "Still up to date. It is worked out once an hour at most.");
  const alerts = panel(page, "Alerts");
  await expect(alerts).toContainText("Negative feedback rose sharply this week");
  await button(page, "Check now").click();
  await toast(page, "1 new alerts.");
  await expect(alerts).toContainText("Nobody answers the late deliveries");
  await expect(alerts).not.toContainText("Maybe the cups");
  const late = alerts.locator("li").filter({ hasText: "Nobody answers" });
  await button(late, "I saw it").click();
  await expect(late).toContainText("Seen");
  await button(late, "Solved").click();
  await expect(late).toHaveCount(0);
  await button(page, "Recommend").click();
  await expect(panel(page, "Recommendations")).toContainText("Answer within 24 hours");
  await expect(panel(page, "Timeline")).toContainText("Slow answers · Solved");
  await page.screenshot({ path: "screens/reputation_health.png", fullPage: true });

  await page.getByRole("tab", { name: "Sources" }).click();
  await button(page, "Follow a place").click();
  await needs(page, "Name");
  await submit(page, { Platform: "Facebook", Name: "Our page", "Only texts with these words": "coffee, قهوة" });
  await toast(page, "Added.");
  await button(page, "Follow a place").click();
  await submit(page, { Platform: "Tripadvisor", Name: "The branch" });
  const places = panel(page, "Places you follow");
  await expect(places.locator("li").filter({ hasText: "The branch" })).toContainText("By hand");
  await button(page, "Read them now").click();
  await expect(places.locator("li").filter({ hasText: "Our page" })).toContainText("Choose the page of this account in Integrations first.");
  await page.screenshot({ path: "screens/reputation_sources.png", fullPage: true });
  await button(places.locator("li").filter({ hasText: "The branch" }), "Stop following").click();
  await button(dialog(page), "Delete").click();
  await expect(places).not.toContainText("The branch");

  await page.getByRole("tab", { name: "Reports" }).click();
  await button(page, "Write a report").click();
  await submit(page, { Kind: "Weekly" });
  await toast(page, "The report is ready.");
  await expect(panel(page, "Reports")).toContainText("A month of waiting.");

  // A member reads it all and decides nothing; the team is not theirs to see.
  const staff = await open("repute-staff", { lang: "ar", ...PHONE });
  await go(staff, "/reputation-intelligence#health");
  await expect(staff.getByRole("heading", { name: "درجة السمعة" })).toBeVisible();
  await expect(button(staff, "احسب")).toHaveCount(0);
  for (const [tab, seen] of [["الدرجة والتنبيهات", "التنبيهات"], ["المصادر", "الأماكن التي تتابعها"], ["التقارير", "ردود جاهزة للنشر"]]) {
    await staff.getByRole("tab", { name: tab }).click();
    await expect(staff.getByRole("heading", { name: seen, exact: true })).toBeVisible();
    const wide = await staff.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
    expect(Math.max(...wide), `${tab} is wider than the phone`).toBeLessThanOrEqual(1);
    await staff.screenshot({ path: `screens/reputation_ar_${seen.length}.png`, fullPage: true });
  }
  await expect(staff.getByRole("heading", { name: "الفريق" })).toHaveCount(0);
});

test("reputation: an offer for an angry customer, competitors, and a yes in the hub", async ({ open }) => {
  const page = await open("guard");
  await go(page, "/reputation-intelligence#guard");
  await expect(panel(page, "How it works")).toContainText("Nothing reaches a customer");
  page.allowed.add(422);
  await button(page, "Compare").click();
  await toast(page, "There is not enough to compare yet.");

  await button(page, "Win one back").click();
  await submit(page, { "Or what the customer wrote": "Thank you, all good" });
  await toast(page, "This customer is not angry enough for an offer.");
  await button(page, "Win one back").click();
  await submit(page, { "Or what the customer wrote": "Cancel my order, I want my money back!" });
  await toast(page, "An offer waits for approval in the operations hub.");
  const offers = panel(page, "Customers who may leave");
  await expect(offers).toContainText("Waiting for approval");
  await expect(offers).toContainText("Please give us another chance.");
  // Nobody promised that much.
  await expect(offers).not.toContainText("900");

  const rivals = panel(page, "Competitors");
  await button(page, "Add a competitor").click();
  await needs(page, "Name");
  await submit(page, { Name: "Brew Bros", Website: "https://brewbros.example", "Address of their price page": "http://brewbros.example/prices" }, { error: "https" });
  await submit(page, { "Address of their price page": "" });
  await expect(rivals).toContainText("brewbros.example");
  await button(page, "Suggest some").click();
  await toast(page, "1 suggested. Check them first.");
  const bean = rivals.locator("li").filter({ hasText: "Bean House" });
  await expect(bean).toContainText("Suggested by the AI, not checked");
  await button(bean, "This is one").click();
  await expect(bean).not.toContainText("not checked");
  await button(bean, "Stop watching: Bean House").click();
  await sure(page, "Stop watching");
  await expect(bean).toContainText("Not watched");
  await button(bean, "Remove: Bean House").click();
  await submit(page, { Why: "no" }, { error: "few words" });
  await submit(page, { Why: "Sells beans to factories" });
  await expect(rivals).not.toContainText("Bean House");

  const reviews = ["date,author,rating,text", ...[1, 2, 3, 4, 5].map((n) => `${day()},Person ${n},1,Brew Bros brought order ${n} late again`), ...[6, 7, 8].map((n) => `${day()},Person ${n},5,Brew Bros has lovely live tracking ${n}`)].join("\n");
  await api(page, "POST", "/api/reputation/import", { source: "google", csv: reviews });
  await api(page, "POST", "/api/reputation/refresh");
  await button(page, "Look for gaps").click();
  await toast(page, "1 found.");
  const gaps = panel(page, "What they are praised for");
  await expect(gaps).toContainText("People like to know where their order is.");
  await gaps.getByRole("combobox", { name: "Status: Live tracking" }).selectOption({ label: "Planned" });
  await toast(page, "Saved.");
  const crises = panel(page, "Unhappy customers of competitors");
  await button(crises, "Search").click();
  await expect(crises).toContainText("Orders do not arrive.");
  await expect(crises).toContainText("Coffee that arrives, every morning");
  await page.screenshot({ path: "screens/reputation_guard.png", fullPage: true });

  await page.getByRole("link", { name: "2 waiting for approval" }).click();
  await button(page, "Approve: Customers of Brew Bros are unhappy (outage)").click();
  await expect(button(page, "Approve: Customers of Brew Bros are unhappy (outage)")).toHaveCount(0);
  await go(page, "/reputation-intelligence#guard");
  await expect(panel(page, "Campaign plans")).toContainText("Coffee that arrives, every morning");
  await expect(panel(page, "Unhappy customers of competitors")).toContainText("Drafts are ready");

  const phone = await open("guard", { lang: "ar", ...PHONE });
  await go(phone, "/reputation-intelligence#guard");
  await expect(panel(phone, "عملاء قد يغادرون")).toContainText("بانتظار الموافقة");
  await phone.screenshot({ path: "screens/reputation_guard_phone.png", fullPage: true });
  const wide = await phone.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
  expect(Math.max(...wide), "the screen is wider than the phone").toBeLessThanOrEqual(1);
});

test("reputation: without a plan the screen says so", async ({ open }) => {
  const page = await open("repute");
  await go(page, "/reputation-intelligence#guard");
  await expect(panel(page, "Protect and compete")).toContainText("This is not part of your plan.");
  await expect(page.getByRole("link", { name: "See the plans" })).toHaveAttribute("href", "/billing");
});
