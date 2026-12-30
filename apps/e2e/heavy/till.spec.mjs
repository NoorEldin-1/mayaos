// The desk of Finance beyond a plain invoice: discounts, plans, credit notes, matching, the assistant, and late payers.
import { api, button, day, dialog, expect, field, go, kpi, panel, row, submit, test, toast } from "./kit.mjs";

const run = (page, engine, action, input = {}) => api(page, "POST", `/api/app/${engine}/run`, { action, input });

test.describe.configure({ mode: "serial" });

test("settings: an address, a tax of a place, and nothing is sent by itself", async ({ open }) => {
  const page = await open("till");
  await go(page, "/finance#settings");
  await expect(field(page, "Send invoices made by themselves to the customer")).not.toBeChecked();
  await expect(field(page, "Remind customers by itself")).not.toBeChecked();
  await field(page, "Address on the invoice").fill("12 Nile St, القاهرة");
  await button(page, "Save").first().click();
  await toast(page, "Saved.");
  await button(page, "Add a place").first().click();
  await submit(page, { Place: "Dubai", "Tax %": "5", "Name of the tax": "VAT" });
  await expect(row(page, "Dubai")).toContainText("5%");
});

test("an invoice with discounts counts while it is written, and prints as a PDF", async ({ open }) => {
  const page = await open("till");
  const { id } = await go(page, "/finance#invoices").then(() => api(page, "POST", "/api/records/contacts", { name: "مؤسسة النور", email: "noor@example.com" }));
  await button(page, "New invoice").first().click();
  const d = dialog(page);
  await expect(field(d, "Tax %")).toHaveValue("14");
  await field(d, "Tax of a place").selectOption({ label: "Dubai · 5%" });
  await expect(field(d, "Tax %")).toHaveCount(0);
  await field(d, "Description").first().fill("تصميم Logo");
  await field(d, "Quantity").first().fill("2");
  await field(d, "Unit price").first().fill("500");
  await field(d, "Discount").first().fill("100");
  await field(d, "Discount on the invoice").selectOption({ label: "Percent" });
  await field(d, "How much off").fill("10");
  // 900, less 10%, and 5% of the 810 that are left
  await expect(d.locator("dl")).toContainText("EGP 850.5");
  await page.screenshot({ path: "screens/finance_form.png", fullPage: true });
  await field(d, "Customer").selectOption(id);
  await submit(page, { "Payment terms": "Net 14", "Your reference": "PO-7", Notes: "شكرًا" });
  await expect(row(page, "مؤسسة النور")).toContainText("EGP 850.5");
  await button(page, "#1").click();
  await expect(page.locator("#invoice")).toContainText("PO-7");
  await expect(page.locator("#invoice")).toContainText("Discount");
  const link = await page.getByRole("link", { name: "Download PDF" }).getAttribute("href");
  for (const lang of ["en", "ar"]) {
    const res = await page.request.get(link.replace(/lang=../, `lang=${lang}`));
    expect(res.headers()["content-type"]).toContain("application/pdf");
    const file = await res.body();
    expect(file.subarray(0, 4).toString()).toBe("%PDF");
    (await import("node:fs")).writeFileSync(`screens/invoice-${lang}.pdf`, file);
  }
  await button(page, "Send to the customer").click();
  await submit(page, { Through: "Email" });
  await toast(page, "This channel is not connected yet.");
  // It is final all the same, and can be paid.
  await expect(page.locator("#invoice")).toContainText("Sent");
});

test("a plan, a payment of its part, too much money, and a credit note", async ({ open }) => {
  const page = await open("till");
  await go(page, "/finance#invoices");
  await button(page, "#1").click();
  await button(page, "Split into parts").click();
  await submit(page, { "Number of parts": "3" });
  await expect(panel(page, "Payment plan")).toContainText("EGP 283.5");
  await button(page, "Add a payment").click();
  await submit(page, { Amount: "283.5" });
  await expect(panel(page, "Payment plan").locator("li").first()).toContainText("Paid");
  page.allowed.add(422);
  await button(page, "Add a payment").click();
  await submit(page, { Amount: "600" }, { error: "Only 567 is left to pay." });
  await submit(page, { "Keep what is too much as credit of the customer": true });
  await expect(page.locator("#invoice")).toContainText("Paid");
  await expect(panel(page, "Payments")).toContainText("EGP 33");
  await button(page, "Give a credit note").click();
  await submit(page, { Amount: "9999" }, { error: "can still be given back" });
  await submit(page, { Amount: "50.5", "Money returned by": "Cash", Reason: "One was broken" });
  await expect(panel(page, "Credit notes")).toContainText("One was broken");
  await expect(page.locator("#invoice")).toContainText("Partly refunded");
  await page.screenshot({ path: "screens/finance_invoice.png", fullPage: true });
});

test("a quick invoice, a payment that finds its invoice, and the ledger", async ({ open }) => {
  const page = await open("till");
  await go(page, "/finance#invoices");
  for (const [name, status] of [["Quick One", "Sent"], ["Quick Two", "Overdue"]]) {
    await button(page, "Quick invoice").click();
    await submit(page, { "Customer name": name, Total: "400", Status: status, Due: status === "Sent" ? day(9) : day(-6) });
    await expect(row(page, name)).toContainText("EGP 400");
  }
  await button(page, "Match a payment").click();
  await field(dialog(page), "Amount received").fill("400");
  await button(dialog(page), "Find the invoice").click();
  await expect(dialog(page)).toContainText("No invoice is a sure match.");
  await expect(dialog(page).locator("li")).toHaveCount(2);
  await dialog(page).locator("li").filter({ hasText: "Quick One" }).getByRole("button", { name: "This one" }).click();
  await toast(page, "The payment was recorded.");
  await expect(row(page, "Quick One")).toContainText("Paid");
  await go(page, "/finance#ledger");
  await expect(row(page, "Quick One")).toContainText("EGP 400");
  await field(page, "Type").selectOption({ label: "Credit note" });
  await expect(page.locator("main ul li")).toHaveCount(1);
  await go(page, "/finance#reports");
  await expect(kpi(page, "Still owed to you")).toContainText("EGP 400");
  await expect(panel(page, "Best customers")).toContainText("Quick One");
});

test("the assistant explains, forecasts and drafts", async ({ open }) => {
  const page = await open("till");
  await go(page, "/finance#assistant");
  await button(page, "Ask").click();
  await expect(page.getByText("1 invoices are late")).toBeVisible();
  await button(page, "What to do about late invoices").click();
  await button(page, "Ask").click();
  await expect(page.locator("main li").filter({ hasText: "Quick Two" })).toContainText("Send a reminder");
  await button(page, "Forecast the cash").click();
  await button(page, "Ask").click();
  await expect(page.getByText("In 90 days")).toBeVisible();
  await page.screenshot({ path: "screens/finance_assistant.png", fullPage: true });
  await button(page, "Look for odd invoices").click();
  await button(page, "Ask").click();
  await button(page, "Write a summary").click();
  await button(page, "Ask").click();
  await expect(page.getByText("The customers still owe 400.")).toBeVisible();
  await button(page, "Draft an invoice").click();
  await field(page, "Customer name").fill("Brief Co");
  await field(page, "What did you do, and for how much?").fill("Two days of design");
  await button(page, "Ask").click();
  await expect(page.locator("main li").filter({ hasText: "Two days of design" })).toBeVisible();
  await button(page, "Save as a draft").click();
  await toast(page, "The draft is in Invoices.");
  await expect(page.locator("#invoice")).toContainText("Brief Co");
});

test("a manager follows who is late, and sees nothing else of the money", async ({ open }) => {
  const admin = await open("till");
  await go(admin, "/finance");
  await run(admin, "finance", "mark_overdue");
  const page = await open("till-manager");
  await go(page, "/finance");
  await expect(page.getByRole("tab", { name: "Invoices" })).toHaveCount(0);
  await expect(kpi(page, "Still to collect")).toContainText("EGP 400");
  await button(page, "Analyse all debts").click();
  await expect(panel(page, "All debts together")).toContainText("1 open debts");
  await button(page, "Best first").click();
  await button(page, "Quick Two").click();
  await button(page, "Score the risk").click();
  await expect(page.getByText("High risk · 75")).toBeVisible();
  await button(page, "What should I do?").click();
  await expect(page.getByText("They can pay in parts")).toBeVisible();
  await field(page, "Message of the customer").fill("I will pay 250 in five days");
  await button(page, "Read it").click();
  await button(page, "Record this promise").click();
  await expect(panel(page, "What was agreed")).toContainText("EGP 250");
  await button(page, "Propose a settlement").click();
  await submit(page, {});
  await expect(panel(page, "What was agreed")).toContainText("EGP 360");
  await button(page, "Assign").click();
  await submit(page, { Person: "Manager till" });
  await expect(page.getByText("Given to").first()).toBeVisible();
  await button(page, "Send a reminder").click();
  await submit(page, { Through: "Email" });
  await toast(page, "The customer has no address for this channel.");
  await button(page, "Disputed").click();
  await submit(page, { "What is wrong with the bill?": "Two pieces were missing" });
  await expect(button(page, "Send a reminder")).toHaveCount(0);
  await page.screenshot({ path: "screens/finance_case.png", fullPage: true });
  await button(page, "The dispute is settled").click();
  await expect(button(page, "Send a reminder")).toBeVisible();
  await button(page, "Send to legal").click();
  await button(dialog(page), "Send").click();
  await expect(button(page, "Send to legal")).toHaveCount(0);
  page.allowed.add(403);
  expect(await page.evaluate(async () => (await fetch("/api/records/invoices")).status)).toBe(403);
  const member = await open("till-staff");
  member.allowed.add(403);
  await go(member, "/finance#collections");
  await expect(member.getByText("Only admins of this workspace can open this section.")).toBeVisible();
});
