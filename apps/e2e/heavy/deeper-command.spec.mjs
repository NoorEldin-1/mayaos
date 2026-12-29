import { readFileSync } from "node:fs";
import { api, button, dialog, expect, fill, go, panel, remove, row, submit, test, toast } from "./kit.mjs";

const label = (page, text) => page.locator("label").filter({ hasText: text });
const addStep = (page, name) => page.getByRole("combobox", { name: "Add a step" }).selectOption({ label: name });
const step = (page, title) => page.locator("ol > li").filter({ has: page.getByRole("heading", { name: title }) });

test("automation: conditions, trial, a deal, a wait, and cancelling it", async ({ open }) => {
  const page = await open("chief");
  await go(page, "/smart-automations");
  await button(page, "Empty automation").click();
  await label(page, "Name").locator("input").first().fill("Big leads");
  await label(page, "When").locator("select").first().selectOption({ label: "A new lead arrives" });
  await button(page, "Add a condition").click();
  await page.getByLabel("What to look at").selectOption({ label: "Phone" });
  await page.getByLabel("Comparison").selectOption({ label: "is known" });
  await expect(page.getByLabel("Value", { exact: true })).toHaveCount(0);
  await button(page, "Add a condition").click();
  await page.getByLabel("Value", { exact: true }).fill("offices, مكاتب");
  await addStep(page, "Create a deal");
  await page.getByLabel("Value (a number, or the amount of the event)").fill("2500");
  await addStep(page, "Wait");
  await step(page, "2. Wait").getByLabel("Unit").selectOption({ label: "hours" });
  await expect(page.getByLabel("How long")).toHaveValue("1");
  await page.getByLabel("How long").fill("3");
  await addStep(page, "Go on only if");
  await step(page, "3. Go on only if").getByLabel("What to look at").selectOption({ label: "Email" });
  await step(page, "3. Go on only if").getByLabel("Comparison").selectOption({ label: "is not known" });
  await addStep(page, "Send to another system (webhook)");
  await page.getByLabel("Address that receives it").fill("https://example.com/hook");

  const trial = panel(page, "Try it without doing anything");
  await button(trial, "Show what happens").click();
  await expect(trial.getByText("It would not start: the conditions are not met.")).toBeVisible();
  await button(page, "Remove condition 1").click();
  await trial.getByLabel("Example: What they wrote").fill("Coffee for OFFICES");
  await button(trial, "Show what happens").click();
  await expect(trial).toContainText("Sara Adel · 2500");
  await expect(trial).toContainText("3 hours");
  await expect(trial).toContainText("example.com");
  await page.screenshot({ path: "screens/deep_automation.png", fullPage: true });
  await page.locator('form button[type="submit"]').click();
  await expect(row(page, "Big leads")).toContainText("On");
  await api(page, "POST", "/api/records/contacts", { name: "Quiet Quinn", notes: "Just looking" });
  await api(page, "POST", "/api/records/contacts", { name: "Office Olga", notes: "Coffee for offices", phone: "0100" });
  await go(page, "/smart-automations#runs");
  const run = page.locator("details").filter({ hasText: "Big leads" });
  await expect(async () => { await button(page, "Refresh").click(); await expect(run).toContainText("Waiting for its time", { timeout: 1500 }); }).toPass({ timeout: 40_000 });
  await expect(run).toHaveCount(1);
  await run.locator("summary").click();
  await expect(run).toContainText("Office Olga · 2500");
  await expect(run).toContainText("Goes on at");
  await button(run, "Cancel this run").click();
  await toast(page, "Cancelled.");
  await expect(run).toContainText("Cancelled");
  await go(page, "/sales");
  await expect(page.getByText("Office Olga").first()).toBeVisible();
  // Opened again, the wait is still three hours.
  await go(page, "/smart-automations");
  await button(page, "Edit: Big leads").click();
  await expect(page.getByLabel("How long")).toHaveValue("3");
  await button(page, "Back").click();
});

test("the new examples open ready to save", async ({ open }) => {
  const page = await open("chief");
  await go(page, "/smart-automations");
  for (const name of ["New lead → deal and a follow-up after two days", "Large payment → tell the admins", "Appointment booked → prepare for it", "Website down → urgent task"]) {
    await page.getByRole("button", { name: new RegExp(`^${name}`) }).last().click();
    await label(page, "Turned on").locator("input").uncheck();
    await page.locator('form button[type="submit"]').click();
    await expect(row(page, name).first()).toContainText("Off");
  }
});

test("operations: what waits, health, goals and the week", async ({ open }) => {
  const page = await open("chief");
  await go(page, "/time");
  await api(page, "POST", "/api/records/tasks", { title: "Send the offer", due_at: "2026-01-01T08:00:00Z" });
  await go(page, "/operations-hub");
  await button(page, "Show: Late tasks").click();
  await expect(panel(page, "Needs attention")).toContainText("Send the offer");
  await expect(panel(page, "Health of the sections")).toContainText("Late tasks (1)");
  await page.screenshot({ path: "screens/deep_operations.png", fullPage: true });
  await page.getByRole("tab", { name: "Goals" }).click();
  await button(page, "Set a goal").first().click();
  await submit(page, { "Goal for this month": "0" }, { error: "Write a number above zero." });
  await submit(page, { "Goal for this month": "4" });
  await expect(row(page, "New contacts")).toContainText("of 4");
  await button(page, "Set a goal").click();
  await submit(page, { "What to reach": "Income received", "Goal for this month": "50000" });
  await button(page, "Change: New contacts").click();
  await submit(page, { "Goal for this month": "2" });
  await expect(row(page, "New contacts")).toContainText("Reached");
  await page.screenshot({ path: "screens/deep_goals.png", fullPage: true });
  await button(page, "Remove: Income received").click();
  await button(dialog(page), "Remove").click();
  await expect(row(page, "Income received")).toHaveCount(0);
  await page.getByRole("tab", { name: "Week" }).click();
  await expect(panel(page, "The last seven days")).toContainText("New contacts");
  const staff = await open("chief-staff");
  await go(staff, "/operations-hub#goals");
  await expect(row(staff, "New contacts")).toBeVisible();
  await expect(button(staff, "Set a goal")).toHaveCount(0);
  await go(staff, "/operations-hub#week");
  await expect(panel(staff, "The last seven days")).not.toContainText("Income received");
});

test("agent: brief, saved questions, and what it remembers", async ({ open }) => {
  const page = await open("chief");
  await go(page, "/ai-agent");
  await button(page, "Write my brief").click();
  await expect(page.getByText("- Late tasks: 1")).toBeVisible();
  await page.reload();
  await expect(page.getByText("- Late tasks: 1")).toBeVisible();
  await page.getByText("Saved questions").click();
  await button(page, "Save a question").click();
  await submit(page, { Text: "How many contacts do we have?", "For everyone in the workspace": true });
  await button(page, "How many contacts do we have?").click();
  await expect(page.getByText(/^You have \d+ contacts\.$/)).toBeVisible();
  await page.getByLabel("Your message").fill("Remember that we close on Fridays");
  await button(page, "Send").click();
  await expect(page.getByText("Confirm these changes")).toBeVisible();
  await button(page, "Do it").click();
  await expect(page.getByText("✓ we close on Fridays")).toBeVisible();
  await page.getByText("What it remembers").click();
  await expect(button(page, "Delete: we close on Fridays")).toBeVisible();
  await page.getByLabel("Your message").fill("Give me the sales report");
  await button(page, "Send").click();
  await expect(page.getByText(/^Open deals: \d+$/)).toBeVisible();
  await page.screenshot({ path: "screens/deep_agent.png", fullPage: true });
  await remove(page, "Delete: we close on Fridays");
  await expect(button(page, "Delete: we close on Fridays")).toHaveCount(0);
  const staff = await open("chief-staff");
  await go(staff, "/ai-agent");
  await expect(button(staff, "How many contacts do we have?")).toBeVisible();
  await expect(button(staff, "Delete: How many contacts do we have?")).toHaveCount(0);
});

test("usage: budget, a limit for each person, forecast and the file", async ({ open }) => {
  const page = await open("chief");
  await go(page, "/usage");
  const box = panel(page, "Monthly limit");
  await expect(box).toContainText("At this pace, by the end of the month");
  await fill(box, { "Stop AI after spending this many dollars a month": "0.0", "Most requests for one person a month": "500" });
  await button(box, "Save").click();
  await toast(page, "Saved.");
  await fill(box, { "Stop AI after spending this many dollars a month": "0.01" });
  await button(box, "Save").click();
  await expect(box.getByLabel("Stop AI after spending this many dollars a month")).toHaveValue("0.01");
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Save as CSV").click()]);
  const text = readFileSync(await file.path(), "utf8");
  expect(text).toContain('"day","person","section"');
  expect(text).toContain("Admin chief");
  await page.screenshot({ path: "screens/deep_usage.png", fullPage: true });
  await fill(box, { "Stop AI after spending this many dollars a month": "", "Most requests for one person a month": "" });
  await button(box, "Save").click();
  await toast(page, "Saved.");
});
