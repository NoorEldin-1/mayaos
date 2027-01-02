import { button, day, dialog, expect, field, fill, go, kpi, needs, panel, remove, row, search, submit, sure, test, toast, holds } from "./kit.mjs";

test("business details: refuse, save, and use them elsewhere", async ({ open }) => {
  const page = await open("office");
  await go(page, "/operations-hub");
  await expect(page.getByText("Nothing is waiting for you.")).toBeVisible();
  await expect(kpi(page, "Background service")).toContainText("Running");
  await page.getByRole("tab", { name: "Business details" }).click();
  page.allowed.add(422);
  await fill(page, { "About the business": "Coffee for offices", Currency: "pounds", "Tax %": "5", Country: "Egypt", "Time zone": "Africa/Cairo" });
  await button(page, "Save").click();
  await expect(page.getByText("Use a three-letter currency code")).toBeVisible();
  await fill(page, { Currency: "aed" });
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await page.reload();
  await expect(field(page, "Currency")).toHaveValue("AED");
  await holds(field(page, "Time zone"), "Africa/Cairo");
  await go(page, "/finance#invoices");
  await button(page, "New invoice").first().click();
  await submit(page, { "Or write a name": "Dubai Cafe", Description: "Beans", "Unit price": "100" });
  await expect(row(page, "Dubai Cafe")).toContainText("AED 105");
  await button(row(page, "Dubai Cafe"), "Mark as sent").click();
  await sure(page, "Yes, it was sent");
  await expect(row(page, "Dubai Cafe")).toContainText("Sent");
  await go(page, "/operations-hub#settings");
  await fill(page, { Currency: "USD" });
  await button(page, "Save").click();
  await expect(page.getByText("still unpaid in the old currency")).toBeVisible();
});

test("legal: draft, edit, review, details, dates, filters, delete", async ({ open }) => {
  const page = await open("office");
  await go(page, "/legal-advisor");
  await button(page, "Draft with AI").click();
  await needs(page, "Title");
  await submit(page, { Title: "Supply agreement", Type: "Service agreement", "Other party": "Nile Cafe", "What was agreed?": "Ten kilos a month", Country: "Egypt" });
  const text = page.getByLabel("Document text");
  await expect(text).toHaveValue(/Studio office and Nile Cafe[\s\S]*Ten kilos a month[\s\S]*\[start date\]/);
  await expect(button(page, "Save text")).toBeDisabled();
  await button(page, "Review this document").click();
  await expect(panel(page, "Review")).toContainText("No end date");
  await expect(panel(page, "Review")).toContainText("Missing clauses");
  await text.fill("1. Ten kilos a month until June.");
  await expect(button(page, "Review again")).toBeDisabled();
  await button(page, "Save text").click();
  await toast(page, "Saved.");
  // A review of the old text would mislead.
  await expect(button(page, "Review this document")).toBeVisible();
  await button(page, "Details").click();
  page.allowed.add(422);
  await submit(page, { Starts: day(5), Ends: day(1) }, { error: "The end date is before the start date." });
  await submit(page, { Starts: "2026-01-01", Ends: day(12), Status: "Active", Value: "500" });
  await button(page, "Back").click();
  await expect(row(page, "Supply agreement")).toContainText("Soon");
  await button(page, "Add a document").click();
  await submit(page, { Title: "Old lease", Type: "Lease", Status: "Ended", Text: "Ended long ago" });
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Ended" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await page.getByRole("combobox", { name: "Type" }).selectOption({ label: "Service agreement" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Type" }).selectOption("");
  await search(page, "nile");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await search(page, "");
  await remove(page, "Delete Old lease");
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Contracts ending within 30 days/ })).toContainText("1");
  await expect(panel(page, "What happened")).toContainText("Deleted document Old lease");
});

const ask = async (page, text) => {
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
};

test("agent: answer from the data, propose, cancel, do, change, draft a post", async ({ open }) => {
  const page = await open("office");
  await go(page, "/ai-agent");
  await button(page, "What needs my attention today?").click();
  await expect(page.getByText(/Waiting for you: .*contracts_ending 1/)).toBeVisible();
  await ask(page, "How many documents do we have?");
  await expect(page.getByText("You have 1 documents.")).toBeVisible();
  await ask(page, "Add a task to call the printer");
  await expect(page.getByText("Confirm these changes")).toBeVisible();
  await button(page, "Cancel").click();
  await expect(page.getByText("Cancelled. Nothing was changed.")).toBeVisible();
  await ask(page, "Add a task to call the baker");
  await button(page, "Do it").click();
  await expect(page.getByText("✓ tasks: call the baker")).toBeVisible();
  await ask(page, "Mark the task call the baker as done");
  await expect(page.getByText("Confirm these changes")).toBeVisible();
  await button(page, "Do it").click();
  await expect(page.getByText("✓ tasks: call the baker")).toHaveCount(2);
  await ask(page, "Write a draft post about cold brew");
  await button(page, "Do it").click();
  await expect(page.getByText("✓ post")).toBeVisible();
  await go(page, "/time#tasks");
  await expect(row(page, "call the baker")).toContainText("Done");
  await expect(row(page, "call the printer")).toHaveCount(0);
});

test("agent: conversations are kept, a failed question is not lost, delete", async ({ open }) => {
  const page = await open("office");
  await go(page, "/ai-agent");
  await button(page, "What needs my attention today?").first().click();
  await expect(page.getByText(/Waiting for you/)).toBeVisible();
  page.allowed.add(502);
  await ask(page, "AI-BREAKS please");
  await toast(page, "The model is overloaded");
  await expect(page.getByLabel("Your message")).toHaveValue("AI-BREAKS please");
  await button(page, "New conversation").click();
  await page.getByLabel("Your message").fill("");
  await ask(page, "Second talk");
  await expect(page.getByText("You said: Second talk")).toBeVisible();
  await page.reload();
  await button(page, "Second talk").click();
  await expect(page.getByText("You said: Second talk")).toBeVisible();
  await remove(page, "Delete: Second talk");
  await expect(button(page, "Second talk")).toHaveCount(0);
});

test("agent: an ordinary member gets no more rights through it", async ({ open }) => {
  const page = await open("office-staff");
  await go(page, "/ai-agent");
  await ask(page, "Add an expense of 100 for Rent");
  await expect(page.getByText("I could not do that: This person is not allowed to change that.")).toBeVisible();
  await ask(page, "How many invoices do we have?");
  await expect(page.getByText("I could not do that: Insufficient permissions.")).toBeVisible();
  page.allowed.add(403);
  await go(page, "/usage");
  // What the month cost stays with the admins; the counts are for everybody.
  await expect(page.getByRole("tab", { name: "This month" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Costs" })).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("$");
  // Everybody may ask about the law, but the contracts stay with the admins.
  await go(page, "/legal-advisor#documents");
  await expect(page.getByRole("tab", { name: "Ask" })).toBeVisible();
  for (const name of ["Documents", "Templates", "Dates"]) await expect(page.getByRole("tab", { name, exact: true })).toHaveCount(0);
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Contracts ending/ })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Business details" })).toHaveCount(0);
  await expect(panel(page, "What happened")).not.toContainText("lease");
});

test("usage: counts, periods, and a limit that really stops the AI", async ({ open }) => {
  const page = await open("office");
  await go(page, "/usage");
  await expect(panel(page, "By section")).toContainText("Legal Advisor");
  await expect(panel(page, "By section")).toContainText("AI Agent");
  await expect(panel(page, "By person")).toContainText("Member office");
  await expect(panel(page, "By model")).toContainText("gpt-4o-mini");
  await expect(kpi(page, "Estimated cost")).toContainText("$0.0");
  for (const period of ["7 days", "90 days"]) {
    await page.getByRole("tab", { name: period }).click();
    await expect(panel(page, "By section")).toContainText("Legal Advisor");
  }
  await fill(page, { "Stop AI after this many requests a month": "1" });
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await expect(panel(page, "Monthly limit")).toContainText("of 1 this month.");
  await go(page, "/ai-agent");
  page.allowed.add(429);
  await ask(page, "One more question");
  await toast(page, "reached its monthly AI limit");
  await expect(button(page, "One more question")).toHaveCount(0);
  await go(page, "/usage");
  await fill(page, { "Stop AI after this many requests a month": "" });
  await button(page, "Save").click();
  await expect(panel(page, "Monthly limit")).toContainText("this month, no limit.");
  await go(page, "/ai-agent");
  await ask(page, "One more question");
  await expect(page.getByText("You said: One more question")).toBeVisible();
});

test("mail server: refuse, save, test, and take it away again", async ({ open }) => {
  const page = await open("office");
  await go(page, "/settings#email");
  await expect(page.getByText("Not set up", { exact: true })).toBeVisible();
  page.allowed.add(422);
  const own = { Server: "127.0.0.1", "User name": "shop", Password: "secret-word", "Sender address": "shop@example.com" };
  await fill(page, own);
  await button(page, "Save").click();
  await expect(page.getByText("This server address is not allowed.", { exact: false })).toBeVisible();
  // An address kept for examples: allowed, and nobody answers there.
  await fill(page, { Server: "203.0.113.5" });
  await button(page, "Save").click();
  await toast(page, "Saved. Send a test email to start using it.");
  await expect(page.getByText("Not tested yet")).toBeVisible();
  await expect(field(page, "Password")).toHaveValue("");
  await button(page, "Send test").click();
  await expect(page.getByText("The mail server did not accept the test.", { exact: false }).first()).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(field(page, "Server")).toHaveValue("203.0.113.5");
  await expect(page.getByText("Not tested yet")).toBeVisible();
  await button(page, "Remove").click();
  await button(dialog(page), "Remove").click();
  await expect(page.getByText("Not set up", { exact: true })).toBeVisible();

  const member = await open("office-staff");
  await go(member, "/settings");
  await expect(member.getByRole("tab", { name: "Team" })).toBeVisible();
  await expect(member.getByRole("tab", { name: "Email" })).toHaveCount(0);
});
