// The admin panel of the platform. Nothing here switches AI off or starts maintenance: the other tests are running.
import { button, dialog, expect, field, fill, go, kpi, panel, remove, row, search, submit, test } from "./kit.mjs";

test("customers: find a workspace, change its plan, suspend it, open it again", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#tenants");
  await field(page, "Workspace name or an email").fill("boss-staff@example.com");
  await expect(page.locator("main li")).toHaveCount(1);
  await page.locator("main li button").click();
  await expect(kpi(page, "People")).toContainText("2");
  await button(page, "Plan and limits").click();
  await submit(page, { Plan: "Pro", "Most AI cost a month, in dollars": 5 });
  await expect(page.locator("main")).toContainText("Cap $5.00 a month");
  await button(page, "Suspend").click();
  await submit(page, { "Reason (the customer sees it)": "Not paid yet" });
  const member = await open("boss-staff");
  await go(member, "/sales");
  await expect(member.getByRole("alert").filter({ hasText: "suspended" })).toBeVisible();
  await button(page, "Open again").click();
  await button(dialog(page), "Open again").click();
  await expect(button(page, "Suspend")).toBeVisible();
  await go(page, "/admin#log");
  await expect(page.locator("main li").filter({ hasText: "Opened again" }).first()).toContainText("Studio boss");
  member.allowed.add(403);
  await go(member, "/admin");
  await expect(member.getByRole("tab", { name: "Audit log" })).toHaveCount(0);
});

test("plans: a new price reaches the public page", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#plans");
  await button(page, "Edit Team").click();
  await submit(page, { "Price a month": 123 });
  await expect(page.locator("main li").filter({ hasText: "Team" })).toContainText("$123");
  const visitor = await open(null, { ip: "10.9.0.3" });
  await go(visitor, "/pricing");
  await expect(visitor.locator("main").first()).toBeVisible();
  const { plans } = await visitor.evaluate(() => fetch("/api/public/plans").then((r) => r.json()));
  expect(plans.TEAM.amount_monthly).toBe(123);
});

test("models and use: add one, test one, see the cost", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#models");
  await button(page, "Add model").first().click();
  await submit(page, { "Name at the AI service": "trial-model", "Dollars for a million tokens read": 1, "Dollars for a million tokens written": 2 });
  await search(page, "trial-model");
  await expect(row(page, "trial-model").first()).toContainText("$1 / $2");
  await button(page, "Test trial-model").click();
  await expect(row(page, "trial-model").first()).toContainText("Works");
  await remove(page, "Delete trial-model");
  await go(page, "/admin#usage");
  await expect(kpi(page, "Requests")).toBeVisible();
  await expect(panel(page, "By workspace")).toContainText("Test Studio");
});

test("prompts and legal texts: add, find, delete", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#prompts");
  await button(page, "Add prompt").first().click();
  await submit(page, { Title: "Friday offer", Text: "Write about our Friday offer" });
  await expect(row(page, "Friday offer").first()).toContainText("Ready prompt");
  await remove(page, "Delete Friday offer");
  await go(page, "/admin#legal");
  await button(page, "Add text").first().click();
  await submit(page, { Title: "Rent law", Text: "Three months." });
  await expect(row(page, "Rent law").first()).toBeVisible();
  await remove(page, "Delete Rent law");
});

test("settings: an announcement, an incident and a story appear where they should", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#settings");
  await expect(panel(page, "This server")).toBeVisible();
  await button(page, "Report an incident").first().click();
  await submit(page, { "Title in English": "Slow posts", "What happens, in English": "We are looking" });
  const visitor = await open(null, { ip: "10.9.0.4" });
  await go(visitor, "/status");
  await expect(visitor.getByRole("heading", { name: "Slow posts" })).toBeVisible();
  await remove(page, "Delete Slow posts");
  await button(page, "Add story").first().click();
  await fill(dialog(page), { Company: "Boss Coffee", "Their words, in English": "It works" });
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page)).toBeHidden();
  await go(visitor, "/customers");
  await expect(visitor.getByText("Nile Studio")).toBeVisible();
  await expect(visitor.getByText("Boss Coffee")).toHaveCount(0);
  await remove(page, "Delete Boss Coffee");
  await button(page, "Add announcement").first().click();
  await submit(page, { "Title in English": "A new inbox" });
  await go(page, "/dashboard");
  await expect(page.getByText("A new inbox")).toBeVisible();
  await button(page, "Hide this announcement").click();
  await expect(page.getByText("A new inbox")).toHaveCount(0);
  await go(page, "/admin#settings");
  await remove(page, "Delete A new inbox");
});

test("unsubscribe: one press, for good", async ({ open }) => {
  const visitor = await open(null, { ip: "10.9.0.5" });
  await go(visitor, "/unsubscribe/smokeemail");
  await expect(visitor.locator("main, body").first()).toContainText("•••@example.com");
  await button(visitor, "Unsubscribe").click();
  await expect(visitor.getByText("will not send marketing emails to this address again")).toBeVisible();
});
