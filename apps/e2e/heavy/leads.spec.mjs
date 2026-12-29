import { api, button, dialog, expect, field, fill, go, kpi, panel, remove, row, submit, test, toast } from "./kit.mjs";

const list = (page) => page.getByRole("searchbox", { name: "Search", exact: true }).first();

test("lead: add, refuse, find, score, write, note, convert, and an offer to an invoice", async ({ open }) => {
  const page = await open("hunt");
  page.allowed.add(422);
  await go(page, "/sales#leads");
  await button(page, "Add a lead").first().click();
  await submit(page, { Name: "Laila Noor" }, { error: "Provide at least an email or a phone number." });
  await submit(page, { Email: "laila.noor@example.com", Company: "Lotus Offices", Source: "Referral", Industry: "Offices" });
  await expect(row(page, "Laila Noor")).toContainText("LEAD-");
  await expect(kpi(page, "Leads")).toBeVisible();
  // The same person again is one file, with the new words added.
  await button(page, "Add a lead").first().click();
  await submit(page, { Name: "Laila N.", Email: "LAILA.noor@example.com", Notes: "Wants a weekly delivery" });
  await toast(page, "already here");
  await list(page).fill("laila.noor@");
  await expect(row(page, "Laila Noor")).toHaveCount(1);
  await button(page, "Highest score first").click();
  await expect(button(page, "Lowest score first")).toBeVisible();
  await row(page, "Laila Noor").getByRole("button", { name: /^Laila Noor/ }).click();

  await button(page, "Score with AI").click();
  await expect(panel(page, "Score")).toContainText("85 / 100");
  await expect(panel(page, "Score")).toContainText("Came with a clear need");
  await expect(panel(page, "Score")).toContainText("Call them today");
  await page.getByRole("tab", { name: /^Notes/ }).click();
  await expect(page.getByText("Wants a weekly delivery")).toBeVisible();
  await page.getByLabel("New note").fill("Likes dark roast");
  await button(page, "Add").click();
  await expect(page.getByText("Likes dark roast")).toBeVisible();
  await page.getByRole("tab", { name: /^Messages/ }).click();
  await page.getByLabel("Channel").selectOption({ label: "WhatsApp" });
  await button(page, "Write it").click();
  await expect(page.getByText("Hello Laila Noor, shall we talk?")).toBeVisible();
  await button(page, "Edit").click();
  await submit(page, { Status: "Contacted" });
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("New → Contacted")).toBeVisible();
  await page.screenshot({ path: "screens/lead.png", fullPage: true });

  await button(page, "Convert to a deal").click();
  await expect(panel(page, "Chance of winning")).toContainText("40%");
  await expect(panel(page, "History")).toContainText("Came from LEAD-");
  await button(page, "Score with AI").click();
  await expect(panel(page, "Chance of winning")).toContainText("72%");
  await expect(panel(page, "Chance of winning")).toContainText("Send the proposal this week");

  await button(page, "Write a proposal").click();
  await button(page, "Suggest this note").click();
  await expect(page.getByLabel("What the AI should know")).toHaveValue(/They care about the price/);
  await page.getByLabel("Another product or service").fill("Training day");
  await button(page, "Add").click();
  await button(page, "Write the proposal").click();
  await expect(panel(page, "Version 1")).toContainText("Training day");
  await expect(panel(page, "Version 1")).toContainText("EGP 900");
  await button(page, "Write a new version").click();
  await expect(panel(page, "Version 2")).toBeVisible();
  await expect(panel(page, "Versions")).toContainText("Version 1");
  // No mail server here: it says so, and does not claim that it was sent.
  await button(page, "Send by email").click();
  // At night the quiet hours speak first, and a manager may go past them.
  const anyway = button(page, "Send anyway");
  const missing = page.getByRole("alert").filter({ hasText: "No email is connected yet" });
  await expect(anyway.or(missing).first()).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  await expect(missing).toBeVisible();
  await button(page, "Make a quote with a link").click();
  await toast(page, "ready as a draft in the Quotes tab");
  await button(page, "Create the invoice").click();
  await toast(page, "A draft invoice is ready in Finance.");
  await expect(button(page, "Invoice made")).toBeDisabled();
  await page.screenshot({ path: "screens/proposal.png", fullPage: true });
  await button(page, "Back").click();
  await expect(panel(page, "Proposal, version 2")).toContainText("Weekly beans");
  await expect(page.getByText("Invoiced", { exact: true })).toBeVisible();
  await button(page, "Mark as lost").click();
  await button(dialog(page), "Confirm").click();
  await expect(panel(page, "History")).toContainText("Closed: Lost");
});

test("leads: delete, old links, intelligence, and a phone in Arabic", async ({ open }) => {
  const page = await open("hunt");
  const act = (action, input) => api(page, "POST", "/api/app/sales/run", { action, input });
  await go(page, "/sales#leads");
  const { lead_id } = await act("create_lead", { name: "Short Visit", phone: "+20 122 000 9999", source: "website" });
  await act("create_deal", { product: "Coffee corner", value: 30000, stage: "negotiation" });
  await page.reload();
  await expect(panel(page, "Where they come from")).toContainText("Website");
  await page.goto(`/sales?lead=${lead_id}`);
  await expect(page.getByRole("heading", { name: "Short Visit" })).toBeVisible();
  await button(page, "Back").click();
  await remove(page, "Delete Short Visit");
  await expect(row(page, "Short Visit")).toHaveCount(0);
  page.allowed.add(404);
  await page.goto(`/sales?lead=${lead_id}`);
  await toast(page, "That lead no longer exists.");
  await page.goto("/sales?customer=nobody");
  await toast(page, "That customer no longer exists.");

  await act("create_lead", { name: "Dr. Mona Adel", email: "mona@example.com" });
  await button(page, "Sales intelligence").click();
  const d = dialog(page);
  await expect(d).toContainText("Reach out today");
  await d.getByRole("tab", { name: "Deals to close" }).click();
  await expect(d).toContainText("High value");
  await d.getByRole("tab", { name: "Overall" }).click();
  await button(d, "Let the AI read the numbers").click();
  await expect(d).toContainText("Call the hot leads first");
  await d.getByRole("tab", { name: "Write a message" }).click();
  await field(d, "Lead").selectOption(await field(d, "Lead").locator("option", { hasText: "Mona" }).getAttribute("value"));
  await button(d, "Write the message").click();
  await expect(d).toContainText("Hello Dr. Mona Adel, shall we talk?");
  await page.keyboard.press("Escape");
  await button(page, "New proposal").click();
  await fill(dialog(page), { "Find a deal or a lead": "Mona" });
  await dialog(page).getByRole("button", { name: /Mona Adel/ }).click();
  await expect(page.getByRole("heading", { name: "Proposal for Dr. Mona Adel" })).toBeVisible();
  await expect(button(page, "Write the proposal")).toBeDisabled();

  const phone = await open("hunt", { lang: "ar", viewport: { width: 360, height: 740 }, isMobile: true });
  for (const path of ["/sales#pipeline", "/sales#leads"]) {
    await go(phone, path);
    await expect(phone.getByText("العملاء المحتملون").first()).toBeVisible();
    await phone.waitForLoadState("networkidle");
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await phone.getByRole("button", { name: /Mona Adel/ }).first().click();
  await expect(phone.getByText("تحويل إلى صفقة")).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await phone.screenshot({ path: "screens/lead_phone_ar.png", fullPage: true });
});
