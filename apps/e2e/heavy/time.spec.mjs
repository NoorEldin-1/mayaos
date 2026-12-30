import { button, dialog, expect, field, fill, go, kpi, panel, PHONE, row, submit, test, toast } from "./kit.mjs";

const fits = async (page) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
const close = async (page) => {
  await button(dialog(page), "Close").click();
  await expect(dialog(page)).toBeHidden();
};

test("hours are written down by their length, and compared with what a person can do", async ({ open }) => {
  const page = await open("clock");
  await go(page, "/time");
  await button(page, "Log hours").click();
  await submit(page, { Hours: "2.5", Kind: "Charged to a client", "What did you work on?": "Draw the shelves" });
  await expect(page.locator("main")).toContainText("Draw the shelves");
  await button(page, "Log hours").click();
  await submit(page, { Hours: "4", "Whose hours, if not yours": "Ali Hassan", "What did you work on?": "Serve the guests" });
  await expect(page.locator("main")).toContainText("Serve the guests");
  await button(page, "Who has too much?").click();
  await button(dialog(page), "Compare").click();
  await expect(dialog(page)).toContainText("2 people wrote hours down.");
  await expect(dialog(page)).toContainText("Ali Hassan");
  await expect(dialog(page)).toContainText("Give them the next job");
  await page.screenshot({ path: "screens/time_load.png" });
  await close(page);

  const staff = await open("clock-staff");
  await go(staff, "/time");
  await expect(button(staff, "Who has too much?")).toHaveCount(0);
  await expect(staff.getByRole("tab", { name: "Planner" })).toHaveCount(0);
  await expect(staff.locator("main")).not.toContainText("Serve the guests");
});

test("the AI says what comes next, plans a day, breaks a project down and answers", async ({ open }) => {
  const page = await open("clock");
  await go(page, "/time#tasks");
  await button(page, "AI help").click();
  const d = dialog(page);
  await button(d, "Show me").click();
  await expect(d).toContainText("The most urgent one comes first.");
  await expect(d.locator("ol li").first()).toContainText("Order the cups");
  await d.getByRole("tab", { name: "My day" }).click();
  await fill(d, { "Hours I can work": "6" });
  await button(d, "Plan my day").click();
  await expect(d).toContainText("Leave an hour for surprises");
  await expect(d.locator("ol li").first()).toContainText("09:00");
  await d.getByRole("tab", { name: "Ask" }).click();
  await fill(d, { "Your question about time and planning": "How do I start?" });
  await button(d, "Ask").click();
  await expect(d).toContainText("You asked: How do I start?");
  await d.getByRole("tab", { name: "A project" }).click();
  await fill(d, { "The project": "Open the second shop", "Hours for all of it, if you know": "14" });
  await button(d, "Break it down").click();
  await expect(d.locator("ol li")).toHaveCount(3);
  await page.screenshot({ path: "screens/time_help.png" });
  await button(d, "Add them as tasks").click();
  await expect(button(d, "Added")).toBeDisabled();
  await close(page);
  await expect(row(page, "Paint the walls")).toHaveCount(1);
});

test("one calendar of tasks, meetings, deadlines and events, seen four ways", async ({ open }) => {
  const page = await open("clock");
  await go(page, "/time#calendar");
  const main = page.locator("main");
  const side = main.locator("section").filter({ has: page.getByRole("heading", { level: 3 }) }).first();
  for (const title of ["Meet the team", "Design the new menu", "Order the cups", "Talk to the supplier", "Renew the licence"]) await expect(side).toContainText(title);
  await expect(side).toContainText("Overlaps");
  await page.screenshot({ path: "screens/time_calendar.png", fullPage: true });
  await button(main, "Tasks").click();
  await expect(side).toContainText("Order the cups");
  await expect(side).not.toContainText("Meet the team");
  await button(main, "Urgent").click();
  await expect(side).not.toContainText("Count the chairs");
  await button(main, "Clear").click();
  await field(main, "Person").selectOption({ label: "Ali Hassan" });
  await expect(side).toContainText("Order the cups");
  await expect(side).not.toContainText("Talk to the supplier");
  await button(main, "Clear").click();
  for (const view of ["Week", "Day"]) {
    await button(main, view).click();
    await expect(main.getByRole("table")).toContainText("Renew the licence");
    await expect(main.getByRole("table")).toContainText("Talk to the supplier");
    await page.screenshot({ path: `screens/time_calendar_${view.toLowerCase()}.png`, fullPage: true });
  }
  await button(main, "Later").click();
  await expect(main.getByRole("table")).toContainText("مراجعة المبيعات");
  await button(main, "Today").click();
  await button(main, "List").click();
  await expect(main).toContainText("Order the cups");
  await button(main, "Meet the team").click();
  await expect(field(dialog(page), "Title")).toHaveValue("Meet the team");
  await expect(field(dialog(page), "Place")).toHaveValue("Main room");
  await close(page);

  // An ordinary member sees the work, not the calendar of the owner.
  const staff = await open("clock-staff");
  await go(staff, "/time#calendar");
  await expect(staff.locator("main")).toContainText("Order the cups");
  await expect(staff.locator("main")).not.toContainText("Meet the team");
  await expect(staff.locator("main")).not.toContainText("Renew the licence");
});

test("the planner without a calendar says what is missing", async ({ open }) => {
  const page = await open("people");
  await go(page, "/time#planner");
  await expect(page.locator("main")).toContainText("Connect Google or Outlook");
  await expect(page.locator("main")).toContainText("Google: needs to be set up on the server first.");
});

test("the planner: the day, free time, a planned week, the report and the settings", async ({ open }) => {
  const page = await open("clock");
  await go(page, "/time#planner");
  await expect(kpi(page, "Meetings today")).toContainText("1 h");
  await expect(kpi(page, "Focused work today")).toContainText("1.5 h");
  await expect(panel(page, "Today")).toContainText("Overlaps");
  await expect(panel(page, "Calendars")).toContainText("Connect again");
  await expect(panel(page, "Calendars")).toContainText("Outlook: needs to be set up on the server first.");
  await panel(page, "Weekly report").getByRole("button", { name: "Write it now" }).click();
  await expect(panel(page, "Weekly report")).toContainText("Most of the week went to meetings.");
  await expect(panel(page, "Weekly report")).toContainText("100%");
  await page.screenshot({ path: "screens/time_planner.png", fullPage: true });

  page.allowed.add(422);
  await button(panel(page, "Calendars"), "Connect again").click();
  await expect(page.getByText("Connecting Google calendars is not set up on this server yet.").first()).toBeVisible();

  await button(page, "Find free time").click();
  await fill(dialog(page), { "What for": "Write the offer" });
  await button(dialog(page), "90 min").click();
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page).locator("li").first()).toContainText("Quiet and early");
  await expect(dialog(page).locator("li").first()).toContainText("One of your best hours");
  await page.screenshot({ path: "screens/time_slots.png" });
  await close(page);

  await button(page, "Plan next week").click();
  await expect(dialog(page)).toContainText("Keeps the week balanced");
  await page.screenshot({ path: "screens/time_week.png" });
  await button(dialog(page), "Dismiss the plan").click();
  await expect(dialog(page)).toBeHidden();
  await toast(page, "Dismissed.");

  await button(page, "Calendar settings").click();
  await submit(page, { "Focused work, %": "90" }, { error: "The shares must add up to 100." });
  await submit(page, { "Focused work, %": "40", "Break, minutes": "20", "Remind before, minutes": "45, 5" });
  await button(page, "Calendar settings").click();
  await expect(field(dialog(page), "Break, minutes")).toHaveValue("20");
  await expect(field(dialog(page), "Remind before, minutes")).toHaveValue("45, 5");
  await close(page);
});

test("the calendar and the planner in Arabic on a small phone", async ({ open }) => {
  const page = await open("clock", { lang: "ar", ...PHONE });
  await go(page, "/time#calendar");
  await expect(page.locator("main")).toContainText("Order the cups");
  await fits(page);
  await page.screenshot({ path: "screens/time_calendar_ar.png", fullPage: true });
  await go(page, "/time#planner");
  await expect(panel(page, "الاقتراحات")).toContainText("Meet the team");
  await expect(panel(page, "الاقتراحات")).not.toContainText("These overlap");
  await fits(page);
  await page.screenshot({ path: "screens/time_planner_ar.png", fullPage: true });
  await button(panel(page, "الاقتراحات"), "رفض").first().click();
  await toast(page, "رُفض الاقتراح.");
  await expect(panel(page, "الاقتراحات")).not.toContainText("Meet the team");
});
