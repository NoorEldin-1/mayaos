// What people do that nobody planned for: impatience, slips, strange words and numbers, two tabs, lost connections.
import { rmSync } from "node:fs";
import { act, api, button, csvFile, day, dialog, expect, field, fill, go, panel, PHONE, row, search, submit, test, toast, walk } from "./kit.mjs";

const records = async (page, name, q = "") => (await api(page, "GET", `/api/records/${name}?all=1&q=${encodeURIComponent(q)}`)).data;
const make = (page, name, body) => api(page, "POST", `/api/records/${name}`, body);
/** Sends the same request several times at the same moment and returns the statuses. */
const together = (page, times, path, body = {}) =>
  page.evaluate(async ([n, p, b]) => {
    const token = decodeURIComponent(/(?:^|; )XSRF-TOKEN=([^;]*)/.exec(document.cookie)?.[1] ?? "");
    const send = () => fetch(p, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", "X-XSRF-TOKEN": token }, body: JSON.stringify(b) }).then((r) => r.status);
    return (await Promise.all(Array.from({ length: n }, send))).sort();
  }, [times, path, body]);
const upload = (page, file) => page.locator('main input[type="file"]').setInputFiles(file);
const fits = async (page, name) => {
  const wide = await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth)));
  expect(wide, `${name} is wider than the screen`).toBeLessThanOrEqual(1);
};

const LONG = "W".repeat(255);
const WORDS = {
  script: '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>',
  sql: "Robert'); DROP TABLE crm_contacts;--",
  template: "{{name}} ${7*7} %s \\n",
  emoji: "👨‍👩‍👧‍👦🇪🇬 مرحبا 👋🏽",
  reversed: "\u202Etxt.exe",
  arabic: "توريد".repeat(51),
};

test("impatient: many clicks and Enter held down save one record", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await fill(dialog(page), { Name: "Three clicks" });
  await dialog(page).locator('button[type="submit"]').click({ clickCount: 3 });
  await expect(dialog(page)).toBeHidden();
  await button(page, "Add a contact").first().click();
  await fill(dialog(page), { Name: "Held Enter" });
  await field(dialog(page), "Name").evaluate((input) => { for (let i = 0; i < 6; i++) input.form.requestSubmit(); });
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, "Held Enter")).toBeVisible();
  expect(await records(page, "contacts", "Three clicks")).toHaveLength(1);
  expect(await records(page, "contacts", "Held Enter")).toHaveLength(1);
  // Deleting by a double click asks once and deletes once.
  await button(page, "Delete Three clicks").dblclick();
  await button(dialog(page), "Delete").dblclick();
  await expect(row(page, "Three clicks")).toHaveCount(0);
  await expect(row(page, "Held Enter")).toBeVisible();

  await go(page, "/time");
  await button(page, "Start").dblclick();
  await expect(button(page, "Stop")).toBeVisible();
  await button(page, "Stop").click();
  await expect(button(page, "Start")).toBeVisible();
});

test("only spaces are not a name, and nothing typed is lost after a refusal", async ({ open }) => {
  const page = await open("odd");
  page.allowed.add(422);
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: "     ", Company: "Kept", Notes: "Kept too" }, { error: "This field is required." });
  await expect(field(dialog(page), "Company")).toHaveValue("Kept");
  await submit(page, { Name: "x".repeat(300) }, { error: "Write at most 255 characters." });
  await submit(page, { Name: "  Trimmed  " });
  expect((await records(page, "contacts", "Trimmed"))[0]).toMatchObject({ name: "Trimmed", company: "Kept", notes: "Kept too" });
});

test("strange words are shown as they are, everywhere, on a desktop and on a phone", async ({ open }) => {
  test.setTimeout(150_000);
  const page = await open("clumsy");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: WORDS.script, Company: WORDS.sql, Notes: WORDS.template });
  await expect(row(page, WORDS.sql)).toContainText("<img src=x");
  for (const name of [...Object.values(WORDS).slice(1), LONG]) await make(page, "contacts", { name, company: name, phone: name.slice(0, 20), notes: name });
  const [contact] = await records(page, "contacts", LONG);
  await make(page, "activities", { contact_id: contact.id, content: LONG });
  for (const title of [WORDS.script, WORDS.emoji, WORDS.arabic, LONG]) {
    await make(page, "deals", { title, value: 1e11, contact_id: contact.id, expected_close: day(5) });
    await make(page, "tasks", { title, notes: title });
    await make(page, "products", { name: title, sku: title.slice(0, 40), price: 1e11, cost: 1, low_stock_at: 5, description: title });
    await make(page, "employees", { name: title, job_title: title, department: title, salary: 1e9 });
    await make(page, "articles", { title, body: `${title}\n${title}` });
    await make(page, "expenses", { spent_on: day(), category: title.slice(0, 100), vendor: title, amount: 1e9 });
    await make(page, "documents", { title, party: title, content: title, value: 1e11, ends_on: day(9), status: "active" });
    await make(page, "reviews", { author: title, content: title, rating: 1 });
    await make(page, "warehouses", { name: title, location: title });
    await make(page, "invoices", { customer_name: title, items: [{ description: title, quantity: 1, unit_price: 5e10 }] });
    await api(page, "POST", "/api/support/tickets", { subject: title, body: title, contact_name: title });
  }
  const [product] = await records(page, "products", LONG);
  await api(page, "POST", "/api/stock/moves", { product_id: product.id, quantity: 1e6, reason: "purchase", note: LONG });
  await act(page, "order.create", { customerId: contact.id, customer: { address: LONG }, lines: [{ refType: "product", refId: product.id, qty: 1, unitPrice: 5e10 }], notes: LONG });
  const [person] = await records(page, "employees", LONG);
  await api(page, "POST", "/api/hr/leaves", { employee_id: person.id, kind: "sick", from_date: day(1), to_date: day(2), reason: LONG });
  const job = await make(page, "jobs", { title: LONG, department: LONG, description: LONG });
  await make(page, "candidates", { job_id: job.id, name: LONG, resume: LONG });

  const phone = await open("clumsy", PHONE);
  const places = [
    "/operations-hub", "/sales", "/sales#contacts", "/sales#forecast", "/hr", "/hr#leaves", "/hr#hiring", "/finance", "/finance#invoices", "/finance#expenses", "/products", "/products#services", "/products#warehouses", "/products#settings", "/products#stock", "/products#orders", "/products#procedures",
    "/time", "/time#tasks", "/time#shifts", "/legal-advisor", "/support", "/support#articles", "/reputation-intelligence", "/reputation-intelligence#reviews", "/usage",
  ];
  await Promise.all([[page, "desktop"], [phone, "phone"]].map(async ([p, size]) => {
    for (const place of places) {
      await go(p, place);
      await expect(p.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(p.getByRole("status", { name: "Loading" })).toHaveCount(0);
      await fits(p, `${place} on a ${size}`);
      await p.screenshot({ path: `screens/odd-${size}${place.replace(/\W/g, "-")}.jpg`, type: "jpeg", quality: 50 });
    }
  }));
  for (const p of [page, phone]) {
    await go(p, "/sales#contacts");
    await button(p, LONG).filter({ visible: true }).click();
    await expect(button(p, "Back")).toBeVisible();
    await fits(p, "the page of a contact with a long name");
    await go(p, "/support");
    await button(p, `#4 ${LONG}`).filter({ visible: true }).click();
    await expect(p.getByLabel("Write a reply")).toBeVisible();
    await fits(p, "a ticket with a long subject");
    expect(await p.evaluate(() => window.hacked), "text ran as code").toBeUndefined();
  }
});

test("strange numbers", async ({ open }) => {
  const page = await open("odd");
  page.allowed.add(422);
  await go(page, "/sales");
  await button(page, "Add a deal").first().click();
  await submit(page, { Deal: "Scientific", Value: "1e15" }, { error: "Write 100,000,000,000 or less." });
  await submit(page, { Value: "1e3" });
  await expect(page.getByRole("region", { name: "New", exact: true })).toContainText("EGP 1,000");

  await go(page, "/finance#invoices");
  await button(page, "New invoice").first().click();
  const d = dialog(page);
  await submit(page, { "Or write a name": "Too rich", Description: "Everything", Quantity: "1000000", "Unit price": "100000000000" }, { error: "The total is too large." });
  await field(d, "Quantity").fill("0");
  await d.locator('button[type="submit"]').click();
  await expect(field(d, "Quantity")).toHaveJSProperty("validity.valid", false);
  await submit(page, { Quantity: "0.333", "Unit price": "0.01", "Tax %": "14.5" });
  await expect(row(page, "Too rich")).toBeVisible();

  await go(page, "/products");
  await button(page, "Add a product").first().click();
  await submit(page, { Name: "Half a warning", Price: "0.005", "Warn when stock reaches": "2.5" }, { error: "Write a whole number." });
  await submit(page, { "Warn when stock reaches": "" });
  await expect(row(page, "Half a warning")).toContainText("EGP 0.01");
});

test("strange dates", async ({ open }) => {
  const page = await open("odd");
  page.allowed.add(422);
  await go(page, "/finance#expenses");
  await button(page, "Add an expense").first().click();
  for (const wrong of ["0026-12-29", "9999-12-31"]) await submit(page, { Category: "Leap", Amount: "5", Date: wrong }, { error: "The date is not valid." });
  await submit(page, { Date: "2028-02-29" });
  await expect(row(page, "Leap")).toContainText("29 Feb 2028");
  const refused = await together(page, 1, "/api/records/expenses", { category: "Leap", amount: 5, spent_on: "2026-02-30" });
  expect(refused).toEqual([422]);

  await go(page, "/time");
  await button(page, "Add by hand").click();
  await submit(page, { "What did you work on?": "Backwards", From: `${day()}T10:00`, To: `${day()}T09:00` }, { error: "The end must be after the start." });
  await submit(page, { To: `${day(3)}T09:00` }, { error: "24 hours" });
  await submit(page, { From: "0026-01-01T10:00", To: "0026-01-01T11:00" }, { error: "The time is not valid." });
  await page.keyboard.press("Escape");
  await button(dialog(page), "Discard").click();
  await expect(dialog(page)).toBeHidden();
});

test("slips: a click outside keeps the form; Escape, back, reload and a wrong address do no harm", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/operations-hub");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await fill(dialog(page), { Name: "Half written" });
  await page.mouse.click(5, 5);
  await expect(field(dialog(page), "Name")).toHaveValue("Half written");
  // Selecting the text and letting go outside the window.
  const box = await field(dialog(page), "Name").boundingBox();
  await page.mouse.move(box.x + 60, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(3, box.y + 10, { steps: 4 });
  await page.mouse.up();
  await expect(field(dialog(page), "Name")).toHaveValue("Half written");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toContainText("Leave without saving what you typed?");
  await button(dialog(page), "Discard").click();
  await expect(dialog(page)).toBeHidden();
  await button(page, "Add a contact").first().click();
  await expect(field(dialog(page), "Name")).toHaveValue("");
  await page.reload();
  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Add a contact").first()).toBeVisible();

  await page.locator('nav a[href="/products"], aside a[href="/products"]').first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Products & Services");
  await button(page, "Add a product").first().click();
  await expect(dialog(page)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sales CRM");
  await expect(dialog(page)).toBeHidden();
  await page.goForward();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Products & Services");

  for (const place of ["/sales#nothing-here", "/sales#%E0%A4%A", "/sales#<b>", "/sales?x[]=1&y=%00#contacts"]) {
    await go(page, place);
    await expect(page.getByRole("tab", { name: "Pipeline" })).toBeVisible();
  }
  // Tabs, language and theme pressed faster than anything can load.
  await go(page, "/finance");
  for (let i = 0; i < 4; i++) for (const tab of ["Invoices", "Bank", "Expenses", "Overview"]) await page.getByRole("tab", { name: tab }).click({ noWaitAfter: true });
  await page.getByRole("tab", { name: "Expenses" }).click();
  await expect(row(page, "Leap")).toBeVisible();
});

test("two tabs: deleted by one, changed by the other", async ({ open }) => {
  const [one, two] = [await open("odd"), await open("odd")];
  two.allowed.add(404).add(422);
  await make(await go(one, "/sales#contacts").then(() => one), "contacts", { name: "Shared person" });
  await one.reload();
  await go(two, "/sales#contacts");
  await button(two, "Edit Shared person").click();
  await button(one, "Delete Shared person").click();
  await button(dialog(one), "Delete").click();
  await expect(row(one, "Shared person")).toHaveCount(0);
  await submit(two, { Company: "Too late" }, { error: "This item no longer exists." });
  await two.keyboard.press("Escape");
  await button(dialog(two), "Discard").click();
  await button(two, "Delete Shared person").click();
  await button(dialog(two), "Delete").click();
  await expect(dialog(two)).toContainText("This item no longer exists.");
});

test("the same request many times at once happens once", async ({ open }) => {
  const page = await open("odd");
  page.allowed.add(422);
  await go(page, "/products");
  const cup = await make(page, "products", { name: "Cup", price: 10 });
  const buyer = await make(page, "contacts", { name: "Buyer" });
  await api(page, "POST", "/api/stock/moves", { product_id: cup.id, quantity: 10, reason: "purchase" });
  // Five orders at the same moment for four pieces each: there are only enough for two.
  const run = (action, input) => together(page, 5, "/api/app/orders/run", { action, input });
  expect(await run("order.create", { customerId: buyer.id, lines: [{ refType: "product", refId: cup.id, qty: 4 }] })).toEqual([200, 200, 422, 422, 422]);
  const { items: [order] } = await act(page, "order.list", {});
  expect(await run("procedure.claim", { id: order.id, stage: "picking" })).toEqual([200, 422, 422, 422, 422]);
  await walk(page, order.id, "packed");
  await act(page, "procedure.claim", { id: order.id, stage: "shipping" });
  expect(await run("order.advance", { id: order.id, to: "shipped" })).toEqual([200, 422, 422, 422, 422]);
  const left = async () => (await api(page, "GET", "/api/stock")).levels.filter((l) => l.product_id === cup.id).reduce((s, l) => s + l.quantity, 0);
  expect(await left()).toBe(6);

  expect(await run("order.createInvoice", { id: order.id })).toEqual([200, 422, 422, 422, 422]);
  expect(await records(page, "invoices", "Buyer")).toHaveLength(1);

  const job = await make(page, "jobs", { title: "Rush" });
  const candidate = await make(page, "candidates", { job_id: job.id, name: "Hired Once" });
  expect((await together(page, 4, `/api/hr/candidates/${candidate.id}/hire`)).filter((s) => s === 200)).toHaveLength(1);
  const people = await records(page, "employees", "Hired Once");
  expect(people).toHaveLength(1);
  const leave = { employee_id: people[0].id, kind: "sick", from_date: day(20), to_date: day(21) };
  expect((await together(page, 4, "/api/hr/leaves", leave)).filter((s) => s === 201)).toHaveLength(1);
  const shift = { employee_id: people[0].id, starts_at: `${day(5)}T09:00:00Z`, ends_at: `${day(5)}T17:00:00Z` };
  expect((await together(page, 4, "/api/records/shifts", shift)).filter((s) => s === 201)).toHaveLength(1);

  await api(page, "POST", "/api/finance/bank/import", { csv: `date,text,amount\n${day()},ONCE,-55` });
  const line = (await api(page, "GET", "/api/finance/bank")).lines.find((l) => l.description === "ONCE");
  expect((await together(page, 4, `/api/finance/bank/${line.id}/match`, { category: "Once" })).filter((s) => s === 200)).toHaveLength(1);
  expect(await records(page, "expenses", "Once")).toHaveLength(1);
});

test("deleting something other things point to breaks none of them", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/products");
  const mug = await make(page, "products", { name: "Doomed mug", price: 7 });
  const branch = await make(page, "warehouses", { name: "Doomed branch" });
  const buyer = await make(page, "contacts", { name: "Doomed buyer" });
  await make(page, "deals", { title: "Orphan deal", contact_id: buyer.id });
  await api(page, "POST", "/api/support/tickets", { subject: "Orphan ticket", contact_id: buyer.id });
  await api(page, "POST", "/api/stock/moves", { product_id: mug.id, warehouse_id: branch.id, quantity: 3, reason: "purchase" });
  const named = await make(page, "contacts", { name: "Named buyer" });
  const { order } = await act(page, "order.create", { customerId: named.id, warehouseId: branch.id, lines: [{ refType: "product", refId: mug.id, qty: 1 }] });
  // Somebody the books still name stays, and so do goods somebody still waits for.
  page.allowed.add(422);
  for (const place of [`contacts/${named.id}`, `products/${mug.id}`]) {
    const refused = await page.evaluate(async (path) => (await fetch(`/api/records/${path}`, { method: "DELETE", headers: { "X-XSRF-TOKEN": decodeURIComponent(/XSRF-TOKEN=([^;]+)/.exec(document.cookie)[1]) } })).status, place);
    expect(refused, place).toBe(422);
  }
  page.allowed.delete(422);
  await act(page, "order.cancel", { id: order.id });
  const worker = await make(page, "employees", { name: "Doomed worker" });
  await make(page, "shifts", { employee_id: worker.id, starts_at: `${day()}T09:00:00Z`, ends_at: `${day()}T12:00:00Z` });
  const job = await make(page, "jobs", { title: "Doomed job" });
  await make(page, "candidates", { job_id: job.id, name: "Orphan candidate" });
  for (const [name, id] of [["contacts", buyer.id], ["products", mug.id], ["warehouses", branch.id], ["employees", worker.id], ["jobs", job.id]]) await api(page, "DELETE", `/api/records/${name}/${id}`);

  await go(page, "/sales");
  await button(page, "Orphan deal").click();
  await expect(button(page, "Edit")).toBeVisible();
  await go(page, "/support");
  await page.locator("tbody tr, main li").getByRole("button", { name: /Orphan ticket/ }).filter({ visible: true }).first().click();
  await expect(page.getByLabel("Write a reply")).toBeVisible();
  for (const place of ["/time#shifts", "/hr#hiring", "/products#stock", "/finance#invoices"]) {
    await go(page, place);
    await expect(page.getByText(/Doomed/)).toHaveCount(0);
  }
  await go(page, "/products#orders");
  await search(page, "Named buyer");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  // The order still says what was on it.
  await expect(page.locator("tbody tr")).toContainText("Cancelled");
  await button(page, order.orderNumber).click();
  await expect(panel(page, "Items")).toContainText("Doomed mug");
});

test("searching for signs, and typing faster than the answers come", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/sales#contacts");
  for (const name of ["100% cotton", "a_b", "back\\slash", "O'Brien", '"quoted"']) await make(page, "contacts", { name });
  await page.reload();
  for (const [typed, found] of [["%", "100% cotton"], ["_", "a_b"], ["\\", "back\\slash"], ["'", "O'Brien"], ['"', '"quoted"']]) {
    await search(page, typed);
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await expect(page.locator("tbody tr")).toContainText(found);
  }
  const box = page.getByRole("searchbox", { name: "Search", exact: true });
  await box.fill("");
  for (const text of ["o", "O'", "zzz", "cotto", "O'Br"]) await box.pressSequentially(text, { delay: 15 }).then(() => text !== "O'Br" && box.fill(""));
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr")).toContainText("O'Brien");
  await box.fill("🙂".repeat(300));
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();
});

test("the last row of the last page", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/time#tasks");
  for (let i = 0; i < 51; i++) await make(page, "tasks", { title: `Task ${String(i).padStart(2, "0")}` });
  await page.reload();
  await button(page, "Next page").click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.locator("tbody tr").getByRole("button", { name: /^Delete/ }).click();
  await button(dialog(page), "Delete").click();
  await expect(page.locator("tbody tr")).toHaveCount(50);
  await expect(button(page, "Next page")).toHaveCount(0);
});

test("wrong files", async ({ open }) => {
  const page = await open("odd");
  page.allowed.add(422).add(413);
  await go(page, "/finance#bank");
  const png = Buffer.from("89504e470d0a1a0a0000000d494844520000000100000001", "hex");
  await upload(page, { name: "photo.png", mimeType: "image/png", buffer: png });
  await toast(page, "needs a date column and an amount column");
  await upload(page, csvFile(""));
  await toast(page, "The file is empty.");
  await upload(page, csvFile(",,,\n,,\n"));
  await toast(page, "The file is empty.");
  await upload(page, csvFile(`date,text,amount\n${`${day()},x,1\n`.repeat(5001)}`));
  await toast(page, "Import at most 5,000 lines at a time.");
  await upload(page, csvFile(`date,text,amount\n${"x".repeat(3_000_000)}`));
  await toast(page, "This is too large.");
  await upload(page, csvFile(`date,text,amount\n${day()},HUGE,99999999999999999999\n2026-02-31,NO SUCH DAY,5\n0001-01-01,OLD,5\n${day()},"UNCLOSED,5`));
  await toast(page, "0 lines added");
  // "Unicode text" from Excel: UTF-16 with tabs.
  await upload(page, csvFile(Buffer.from(`\uFEFFالتاريخ\tالبيان\tالمبلغ\r\n${day()}\tإيداع نقدي\t120\r\n`, "utf16le"), "excel.txt"));
  await toast(page, "1 lines added");
  await expect(row(page, "إيداع نقدي")).toContainText("EGP 120");
});

test("the connection drops while saving", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await page.context().setOffline(true);
  await submit(page, { Name: "Written on a train" }, { error: "The server could not be reached." });
  await search(page, "train").catch(() => undefined);
  await page.context().setOffline(false);
  await submit(page);
  expect(await records(page, "contacts", "Written on a train")).toHaveLength(1);
});

test("signed out in another tab", async ({ open }) => {
  const page = await open("odd-staff");
  page.allowed.add(401).add(419);
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await fill(dialog(page), { Name: "Nobody's" });
  const other = await page.context().newPage();
  await other.goto("/sales");
  await api(other, "POST", "/api/auth/logout", {});
  rmSync(".auth/odd-staff.json");
  await dialog(page).locator('button[type="submit"]').click();
  await page.waitForURL("**/login");
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('input[name="email"]')).toBeVisible();
});

test("visitors: too many requests, a call that is cut, pressed twice and talked over", async ({ open }) => {
  const page = await open("odd");
  await go(page, "/support");
  const { slug } = await api(page, "PUT", "/api/business-settings", { help_enabled: true, call_enabled: true });
  // An address of its own, so that its limits are not shared with the other tests.
  const visitor = await open(null, { ip: "203.0.113.77" });
  visitor.allowed.add(422).add(429);
  for (let i = 1; i <= 6; i++) {
    await visitor.goto(`/help/${slug}`);
    await fill(visitor, { Name: WORDS.script, Email: "a@example.com", Subject: "Again and again", Message: WORDS.emoji.repeat(20) });
    await button(visitor, "Send").dblclick();
    await expect(visitor.getByText(i < 6 ? "We received your request." : "Too many attempts. Please try again later.")).toBeVisible();
  }
  expect((await records(page, "tickets", "Again and again"))).toHaveLength(5);

  await visitor.goto(`/call/${slug}`);
  await button(visitor, "Start the call").dblclick();
  const box = visitor.getByLabel("Write instead of speaking");
  await box.fill("ا".repeat(5000));
  expect((await box.inputValue()).length).toBe(600);
  await box.press("Enter");
  await expect(visitor.getByText("What is your name and number?")).toBeVisible();
  await box.fill("     ");
  await expect(button(visitor, "Send")).toBeDisabled();
  await visitor.reload();
  await expect(button(visitor, "Start the call")).toBeVisible();
  await expect.poll(async () => (await records(page, "calls")).filter((c) => c.status === "active").length).toBe(0);
  visitor.allowed.add(404).add(400);
  for (const path of ["/help/nothing", "/call/%00", "/s/..%2F..%2Fetc", `/help/${"x".repeat(3000)}`]) {
    await visitor.goto(path);
    await expect(visitor.getByText(/not available|not found|bad request|404/i).first()).toBeVisible();
  }
});
