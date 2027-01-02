// Licenses, keys, plans and what a customer sees of them. Billing is not enforced here: the other tests are running.
import { PHONE, api, button, dialog, expect, field, fill, go, kpi, panel, submit, sure, test } from "./kit.mjs";

test("licenses: an exception, a section switched off, more time and the story", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#licenses");
  await expect(page.getByRole("note")).toContainText("Billing is not enforced");
  await expect(kpi(page, "Working")).toBeVisible();
  await field(page, "Workspace name").fill("Studio guard");
  await expect(page.locator("main li")).toHaveCount(1);
  await page.locator("main li button").click();
  await button(page, "Exceptions").click();
  await submit(page, { Seats: 12, Notes: "Agreed by phone" });
  await expect(panel(page, "License")).toContainText("Agreed by phone");
  await expect(panel(page, "License")).toContainText("/ 12");
  await button(page, "Extend").click();
  await submit(page, { Days: 45 });
  await expect(panel(page, "What happened to the license")).toContainText("Extended");
  await button(page, "Budget: Google Scoring").click();
  await submit(page, { "AI budget a month, in dollars": 3 });
  await expect(panel(page, "Sections of this workspace").locator("li").filter({ hasText: "Google Scoring" })).toContainText("$3.00");
  await page.screenshot({ path: "screens/licenses.png", fullPage: true });

  // The customer meets a page that says so, on a phone too.
  const box = page.getByRole("checkbox", { name: "Google Scoring" });
  // The box follows the answer of the server, not the press.
  await box.click();
  await sure(page, "Close the section");
  await expect(box).not.toBeChecked();
  const customer = await open("guard", PHONE);
  await go(customer, "/google-scoring");
  await expect(customer.getByRole("heading", { name: "Not switched on" })).toBeVisible();
  await customer.screenshot({ path: "screens/licenses_locked.png" });
  await box.click();
  await expect(box).toBeChecked();
  await go(customer, "/google-scoring");
  await expect(customer.getByRole("heading", { name: "Not switched on" })).toHaveCount(0);
  await go(customer, "/billing");
  await expect(panel(customer, "Your license")).toContainText("of 12");
  expect(await customer.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("license keys: made once, shown once, taken back", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#keys");
  await button(page, "Make keys").click();
  await fill(dialog(page), { "How many": 2, "Reference of the reseller": "R-e2e" });
  await dialog(page).locator('button[type="submit"]').click();
  // The keys take the place of the form.
  await expect(dialog(page).getByRole("heading", { name: "New keys" })).toBeVisible();
  const keys = (await dialog(page).getByLabel("New keys").innerText()).trim().split("\n");
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^MAYA(-[A-Z0-9]{4}){4}$/);
  await page.keyboard.press("Escape");
  await field(page, "Beginning of a key, email or reference").fill("R-e2e");
  await expect(page.locator("main li")).toHaveCount(2);
  await expect(page.locator("main")).not.toContainText(keys[0]);
  await button(page, "Take back").first().click();
  await button(dialog(page), "Take the key back").click();
  await expect(page.locator("main li").filter({ hasText: "Taken back" })).toHaveCount(1);
});

test("plans: one of our own, with its sections, is offered to customers", async ({ open }) => {
  const page = await open("boss");
  await go(page, "/admin#plans");
  await button(page, "Add a plan").click();
  await submit(page, { "Short name": "AGENCY", "Name customers see": "Agency", "Price a month": 300, "Price a year": 3000 });
  await expect(page.locator("main li").filter({ hasText: "Agency" })).toContainText("Hidden");
  await button(page, "Edit Agency").click();
  await dialog(page).getByLabel("Offered to new customers").check();
  await dialog(page).getByLabel("Choose the sections").check();
  await dialog(page).getByLabel("Finance", { exact: true }).uncheck();
  await submit(page, {});
  await expect(page.locator("main li").filter({ hasText: "Agency" })).not.toContainText("Hidden");
  const customer = await open("law");
  await go(customer, "/billing");
  await expect(customer.locator("main")).toContainText("Agency");
  const impact = await api(customer, "GET", "/api/billing/impact?plan=AGENCY");
  expect(impact.modules_locked).toEqual(["finance"]);
});

test("the month as a member sees it", async ({ open }) => {
  const page = await open("office-staff", { lang: "ar" });
  await go(page, "/usage");
  await expect(page.getByRole("tab", { name: "الأشخاص" })).toBeVisible();
  await expect(page.locator("main")).toContainText("تذاكر الدعم");
  await page.getByRole("tab", { name: "الأشخاص" }).click();
  await expect(panel(page, "المقاعد")).toContainText("أنت");
});
