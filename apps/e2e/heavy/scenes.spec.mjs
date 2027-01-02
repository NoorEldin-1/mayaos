// Every section that draws its work: with data, with nothing, for an ordinary member, and with a great deal of it.
import { api, button, day, expect, go, test } from "./kit.mjs";

const SCENES = ["/dashboard", "/command-center", "/sales", "/marketing#overview", "/strategy", "/analytics", "/support", "/call-center", "/finance", "/products", "/products#orders", "/warehouse", "/hr", "/time", "/time#tasks", "/legal-advisor", "/website", "/reputation-intelligence", "/google-scoring", "/operations-hub", "/operations-hub#approvals", "/knowledge-base", "/usage", "/integrations", "/smart-automations"];
const scene = (page) => page.getByRole("region", { name: /^Scene: / });
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("with data: a thing is picked by the keyboard, the panel tells of it, and the list stands in", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("scenes");
  await go(page, "/dashboard");
  const soon = new Date(Date.now() + 86_400_000).toISOString();
  for (const [url, body] of [
    ["/api/records/deals", { title: "First deal", value: 900, stage: "new" }], ["/api/records/deals", { title: "Second deal", value: 300, stage: "qualified" }],
    ["/api/support/tickets", { subject: "First ticket", contact_name: "Nora", priority: "urgent" }], ["/api/support/tickets", { subject: "Second ticket", contact_name: "Omar", priority: "normal" }],
    ["/api/records/expenses", { category: "Rent", amount: 300, spent_on: day() }], ["/api/records/expenses", { category: "Coffee", amount: 30, spent_on: day() }],
    ["/api/records/employees", { name: "First Person", department: "Kitchen", status: "active", leave_days: 21 }], ["/api/records/employees", { name: "Second Person", department: "Kitchen", status: "active", leave_days: 21 }],
    ["/api/records/documents", { title: "First contract", kind: "contract", status: "active", content: "Text", ends_on: day(10) }], ["/api/records/documents", { title: "Second contract", kind: "contract", status: "active", content: "Text", ends_on: day(90) }],
    ["/api/records/tasks", { title: "First task", priority: "normal", status: "todo", due_at: soon }], ["/api/records/tasks", { title: "Second task", priority: "high", status: "todo", due_at: soon }],
    ["/api/knowledge/documents", { title: "First note", type: "article", body: "We open at nine." }], ["/api/knowledge/documents", { title: "Second note", type: "article", body: "We close at six." }],
  ]) await api(page, "POST", url, body);

  let drawn = 0;
  for (const path of SCENES) {
    await test.step(path, async () => {
      await go(page, path);
      if (!(await scene(page).first().waitFor({ timeout: 6000 }).then(() => true, () => false))) return;
      drawn++;
      // Branches change what is drawn; the others are picked.
      const picks = scene(page).first().locator("button[aria-pressed]:not([data-branch]):visible:enabled");
      if ((await picks.count()) > 1) {
        const name = await picks.nth(1).getAttribute("aria-label");
        await picks.nth(1).focus();
        await page.keyboard.press("Enter");
        await expect(name ? scene(page).first().getByRole("button", { name, exact: true }).first() : picks.nth(1), path).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByTestId("scene-panel").first(), path).not.toBeEmpty();
      }
      const list = button(page, "List");
      if (await list.count()) {
        await list.first().click();
        await expect(page.locator("main table, main ul").first(), path).toBeVisible();
        await button(page, "Scene").first().click();
      }
      expect(await wide(page), path).toBeLessThanOrEqual(0);
    });
  }
  // Those without anything to draw here are told apart in the tests of their own section.
  expect(drawn).toBeGreaterThanOrEqual(14);
});

test("with nothing in it, every section still says what it is for", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("bare");
  for (const path of SCENES) {
    await go(page, path);
    await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
    expect((await page.locator("main").innerText()).trim().length, path).toBeGreaterThan(60);
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
});

test("an ordinary member meets no closed door and no empty page", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("bare-staff");
  for (const path of SCENES) {
    await go(page, path);
    await expect(async () => expect((await page.locator("main").innerText()).trim().length, path).toBeGreaterThan(40)).toPass({ timeout: 10_000 });
  }
});

test("five hundred deals and three hundred tickets: drawn soon, and never as a crowd", async ({ open }) => {
  const page = await open("bulk");
  await go(page, "/dashboard");
  const branch = scene(page).getByRole("button", { name: /^Sales/ });
  await branch.click();
  await expect(scene(page).getByRole("button", { name: /^Bulk deal/ }).first()).toBeVisible();
  expect(await scene(page).getByRole("button", { name: /^Bulk deal/ }).count()).toBeLessThanOrEqual(8);
  for (const path of ["/sales", "/support"]) {
    await go(page, path);
    const began = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(scene(page)).toBeVisible();
    await expect(scene(page).getByText(/Bulk (deal|ticket)/).first()).toBeVisible();
    expect(Date.now() - began, path).toBeLessThan(3000);
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
});
