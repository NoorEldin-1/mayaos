import { button, day, dialog, expect, field, fill, go, kpi, needs, panel, PHONE, remove, row, search, submit, test, toast } from "./kit.mjs";

test("employees: add, refuse, link an account, edit, filter, delete", async ({ open }) => {
  const page = await open("people");
  await go(page, "/hr");
  await expect(page.getByText("No employees yet.")).toBeVisible();
  await button(page, "Add an employee").first().click();
  await needs(page, "Name");
  await expect(field(dialog(page), "Annual leave days")).toHaveValue("21");
  await submit(page, { Name: "Ali Hassan", "Job title": "Barista", Department: "Shop", "Monthly salary": "9000", "Start date": "2026-03-01", "MayaOS account": "Member people", "Annual leave days": "5" });
  await expect(row(page, "Ali Hassan")).toContainText("EGP 9,000");
  await expect(row(page, "Ali Hassan")).toContainText("1 Mar 2026");
  page.allowed.add(422);
  await button(page, "Add an employee").click();
  await submit(page, { Name: "منى السيد", "Monthly salary": "14000.50", "MayaOS account": "Member people" }, { error: "already belongs to another employee" });
  await submit(page, { "MayaOS account": "" });
  for (const name of ["Gone Person", "Typo"]) {
    await button(page, "Add an employee").click();
    await submit(page, { Name: name, "Monthly salary": "100" });
  }
  await button(page, "Gone Person").click();
  await submit(page, { Status: "Left" });
  await expect(row(page, "Gone Person")).toContainText("Left");
  await remove(page, "Delete Typo");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Active" });
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await search(page, "barista");
  await expect(page.locator("tbody tr")).toHaveCount(1);
});

test("salaries go to the expenses once a month, without those who left", async ({ open }) => {
  const page = await open("people");
  await go(page, "/hr");
  await button(page, "Salaries").click();
  await submit(page, { Month: day().slice(0, 7) });
  await toast(page, "EGP 23,000.5 for 2 people added to Finance.");
  page.allowed.add(422);
  await button(page, "Salaries").click();
  await submit(page, {}, { error: "already in the expenses" });
  await submit(page, { Month: "2026-01" });
  await go(page, "/finance#expenses");
  await expect(row(page, "Salaries")).toHaveCount(2);
  await expect(page.locator("tbody")).toContainText("EGP 23,000.5");
  await expect(page.locator("tbody")).toContainText("EGP 14,000.5");
});

test("leaves: the person asks, the admin decides, the balance follows", async ({ open }) => {
  const staff = await open("people-staff");
  await go(staff, "/hr");
  await expect(kpi(staff, "Annual leave left")).toContainText("5");
  await expect(staff.getByRole("tab", { name: "Employees" })).toHaveCount(0);
  staff.allowed.add(422);
  const ask = async (values, options) => {
    await button(staff, "Ask for leave").click();
    await submit(staff, values, options);
  };
  await ask({ "First day": day(2), "Last day": day(1) }, { error: "The last day is before the first day." });
  await submit(staff, { "First day": day(), "Last day": day(1), Reason: "Family trip" });
  await expect(kpi(staff, "Waiting for an answer")).toContainText("1");
  await ask({ "First day": day(1), "Last day": day(3) }, { error: "There is already a leave in these days." });
  await submit(staff, { Type: "Sick", "First day": day(20), "Last day": day(20) });
  // More than the days left is said, and goes to whoever decides.
  await ask({ "First day": day(40), "Last day": day(49), Reason: "Long trip" });
  await toast(staff, "This is more than the annual leave that is left.");

  const page = await open("people");
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Leave requests to decide/ })).toContainText("3");
  await go(page, "/hr#leaves");
  const asked = (text) => panel(page, "Requests").locator("li").filter({ hasText: text });
  const trip = row(page, "Family trip");
  await expect(trip).toContainText("2 days");
  await button(trip, "Approve").click();
  await expect(trip).toContainText("Approved");
  await button(asked("Sick"), "Reject").click();
  await submit(page, { Why: "Inventory week" });
  await expect(asked("Sick")).toContainText("Rejected");
  await expect(asked("Long trip")).toContainText("More than the days left");
  await button(asked("Long trip"), "Reject").click();
  await submit(page);
  await expect(kpi(page, "To decide")).toContainText("0");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Approved" });
  await expect(asked("Sick")).toHaveCount(0);
  await expect(trip).toBeVisible();
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await expect(panel(page, "Annual leave left")).toContainText("3 / 5");
  await button(page, "Enter a leave").click();
  await submit(page, { Employee: "منى السيد", Type: "Unpaid", "First day": day(3), "Last day": day(3) });
  await expect(asked("Unpaid")).toContainText("Approved");

  await staff.reload();
  await expect(kpi(staff, "Annual leave left")).toContainText("3");
  await expect(kpi(staff, "Used this year")).toContainText("2");
  await expect(row(staff, "Sick")).toContainText("Rejected");
  await expect(row(staff, "Sick")).toContainText("Inventory week");
});

test("hiring: job, AI description, candidates, comparison, hire", async ({ open }) => {
  const page = await open("people");
  await go(page, "/hr#hiring");
  await button(page, "Add a job").first().click();
  await submit(page, { "Job title": "Closed job", Status: "Closed" });
  await expect(row(page, "Closed job")).toContainText("Closed");
  await remove(page, "Delete Closed job");
  await button(page, "Write with AI").click();
  await submit(page, { "Job title": "Shop manager", Department: "Shop", "What should it mention?": "Evenings" });
  await button(page, "Edit Shop manager").click();
  await expect(field(dialog(page), "Description")).toHaveValue(/We are looking for a Shop manager.*Evenings/);
  await submit(page, { Department: "Main shop" });
  await expect(row(page, "Shop manager")).toContainText("Main shop");
  await button(page, "Shop manager").click();
  await expect(page.getByText("No candidates yet.")).toBeVisible();
  await button(page, "Add a candidate").first().click();
  await submit(page, { Name: "No CV" });
  await button(page, "Add a candidate").first().click();
  await submit(page, { Name: "Laila Samir", Email: "laila@example.com", "CV text": "Five years in retail" });
  await button(page, "No CV").click();
  await expect(button(page, "Compare CV with the job")).toBeDisabled();
  await button(page, "Back").click();
  await page.getByLabel("Move No CV").filter({ visible: true }).selectOption({ label: "Rejected" });
  await expect(row(page, "No CV").locator("span", { hasText: "Rejected" })).toBeVisible();
  await page.getByRole("combobox", { name: "Stage" }).selectOption({ label: "Applied" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await button(page, "Laila Samir").click();
  await button(page, "Compare CV with the job").click();
  await expect(page.getByText("82 / 100")).toBeVisible();
  await expect(page.getByText("How do you handle a long queue?")).toBeVisible();
  await button(page, "Hire").click();
  await toast(page, "Added to the employees.");
  await expect(button(page, "Hire")).toHaveCount(0);
  await button(page, "Back").click();
  await expect(row(page, "Laila Samir")).toContainText("82/100");
  await expect(page.getByLabel("Move Laila Samir").filter({ visible: true })).toBeDisabled();
  await button(page, "Back").click();
  await page.getByRole("tab", { name: "Employees" }).click();
  await expect(row(page, "Laila Samir")).toContainText("Shop manager");
});

test("timer: start, survive a reload, stop, by hand, refuse, totals, delete", async ({ open }) => {
  const page = await open("people");
  await go(page, "/time");
  await expect(page.getByText("No time in these days.")).toBeVisible();
  await page.getByLabel("What are you working on?").fill("Design the menu");
  await page.getByLabel("Project or client").fill("Blue Door");
  await button(page, "Start").click();
  await expect(page.getByText(/^00:00:0[2-9]$/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^00:00:\d\d$/)).toBeVisible();
  await button(page, "Stop").click();
  await expect(row(page, "Design the menu")).toContainText("0:01");
  page.allowed.add(422);
  await button(page, "Add by hand").click();
  await submit(page, { "What did you work on?": "Meeting", "Project or client": "Blue Door", From: `${day(-1)}T10:00`, To: `${day(-1)}T09:00` }, { error: "The end must be after the start." });
  await submit(page, { To: `${day(-1)}T12:30`, "Charged to a client": true });
  await expect(row(page, "Meeting")).toContainText("2:30");
  await expect(row(page, "Meeting")).toContainText("10:00 – 12:30");
  await expect(row(page, "Meeting")).toContainText("Billable");
  await expect(panel(page, "Hours by project")).toContainText("2:31");
  await expect(panel(page, "Hours by project")).toContainText("Charged to clients: 2:30");
  await expect(panel(page, "Hours by person")).toContainText("Admin people");
  await page.locator('main input[data-kind="date"]').first().fill(day());
  await expect(row(page, "Meeting")).toHaveCount(0);
  await page.locator('main input[data-kind="date"]').first().fill(day(-3));
  await button(row(page, "Meeting"), "Delete entry").click();
  await button(dialog(page), "Delete").click();
  await expect(row(page, "Meeting")).toHaveCount(0);
});

test("tasks: add, assign, late, done, filter, edit, delete", async ({ open }) => {
  const page = await open("people");
  await go(page, "/time#tasks");
  await button(page, "Add a task").first().click();
  await needs(page, "Task");
  await submit(page, { Task: "Call the supplier", Due: `${day(-1)}T10:00`, "Assigned to": "Member people", Priority: "High" });
  await expect(row(page, "Call the supplier")).toContainText("Late");
  await expect(row(page, "Call the supplier")).toContainText("10:00");
  await button(page, "Add a task").click();
  await submit(page, { Task: "Order cups", Status: "In progress" });
  await button(page, "Order cups").click();
  await submit(page, { Task: "Order paper cups", Notes: "200" });
  await page.getByRole("combobox", { name: "Person" }).selectOption({ label: "Member people" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Person" }).selectOption("");
  await button(row(page, "Call the supplier"), "Done").click();
  await expect(row(page, "Call the supplier")).not.toContainText("Late");
  await expect(button(row(page, "Call the supplier"), "Done")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Done" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await remove(page, "Delete Order paper cups");
  await expect(row(page, "Order paper cups")).toHaveCount(0);

  const staff = await open("people-staff");
  await go(staff, "/time#tasks");
  await expect(row(staff, "Call the supplier")).toBeVisible();
  await staff.locator("header button").filter({ has: staff.locator("svg.lucide-bell") }).click();
  await expect(staff.getByText("New task: Call the supplier")).toBeVisible();
});

test("shifts: plan, clash, leave, move, another week, delete", async ({ open }) => {
  const page = await open("people");
  await go(page, "/time#shifts");
  // The leave of today was approved in another test.
  await expect(row(page, "Ali Hassan")).toContainText("Leave");
  page.allowed.add(422);
  const add = async (values, options) => {
    await button(page, "Add a shift").click();
    await submit(page, values, options);
  };
  await add({ Employee: "Ali Hassan", Starts: `${day()}T09:00`, Ends: `${day()}T17:00` }, { error: "on approved leave" });
  await submit(page, { Employee: "منى السيد", Ends: `${day()}T08:00` }, { error: "The shift must end after it starts." });
  await submit(page, { Ends: `${day()}T17:00`, Note: "Opening" });
  const shift = row(page, "منى السيد").getByRole("button", { name: /09:00\s*17:00/ });
  await expect(shift).toBeVisible();
  await add({ Employee: "منى السيد", Starts: `${day()}T16:00`, Ends: `${day()}T20:00` }, { error: "already has a shift at that time" });
  await button(dialog(page), "Cancel").click();
  await button(dialog(page), "Discard").click();
  await shift.click();
  await expect(field(dialog(page), "Note")).toHaveValue("Opening");
  await submit(page, { Starts: `${day()}T10:00` });
  const moved = row(page, "منى السيد").getByRole("button", { name: /10:00\s*17:00/ });
  await expect(moved).toBeVisible();
  await page.getByRole("button", { name: /^Add a shift for Laila Samir/ }).last().click();
  await submit(page);
  await expect(row(page, "Laila Samir").getByRole("button", { name: /09:00\s*17:00/ })).toHaveCount(1);
  await button(page, "Next week").click();
  await expect(moved).toHaveCount(0);
  await button(page, "Previous week").click();
  await moved.click();
  await button(dialog(page), "Delete this shift").click();
  await button(dialog(page), "Delete").click();
  await expect(moved).toHaveCount(0);

  const staff = await open("people-staff");
  await go(staff, "/time#shifts");
  await expect(row(staff, "Laila Samir")).toBeVisible();
  await expect(button(staff, "Add a shift")).toHaveCount(0);
});

test("a login is given, used, and taken away", async ({ open }) => {
  const page = await open("hands");
  await go(page, "/hr");
  await button(page, "Add an employee").first().click();
  await fill(dialog(page), { Name: "Dina Login", Email: "dina-login@example.com", "Annual leave days": "21", "Give them a login": true, "What they may do": "Manager" });
  await dialog(page).locator('button[type="submit"]').click();
  // The window with the password takes the place of the form.
  const shown = dialog(page).filter({ hasText: "The login is ready" });
  await expect(shown).toContainText("dina-login@example.com");
  const password = await shown.locator("dd.font-mono").innerText();
  expect(password.length).toBeGreaterThanOrEqual(14);
  await page.keyboard.press("Escape");

  const dina = await open(null);
  await go(dina, "/login");
  await dina.fill('input[name="email"]', "dina-login@example.com");
  await dina.fill('input[name="password"]', password);
  await dina.click('button[type="submit"]');
  await dina.waitForURL("**/dashboard");
  await go(dina, "/hr");
  // A manager runs the team, and sees no salaries.
  await expect(dina.getByRole("tab", { name: "Leaves" })).toBeVisible();
  await expect(dina.getByRole("tab", { name: "Payslips" })).toHaveCount(0);
  await expect(row(dina, "Dina Login")).toBeVisible();
  await expect(dina.getByRole("columnheader", { name: "Salary" })).toHaveCount(0);
  await button(dina, "Add an employee").first().click();
  await expect(field(dialog(dina), "Monthly salary")).toHaveCount(0);
  await expect(field(dialog(dina), "Give them a login")).toHaveCount(0);
  await submit(dina, { Name: "Added by Dina" });
  await expect(row(dina, "Added by Dina")).toBeVisible();

  await page.reload();
  await button(page, "Login of Dina Login").click();
  await button(dialog(page), "Take the login away").click();
  await button(dialog(page), "Take away").click();
  await expect(button(page, "Give Dina Login a login")).toBeVisible();
  for (const s of [401, 403, 409, 419, 422]) dina.allowed.add(s);
  await dina.goto("/hr");
  await expect(row(dina, "Dina Login")).toHaveCount(0);
});

test("several people at once, open work that stays, and advice about it", async ({ open }) => {
  const page = await open("hands");
  await go(page, "/hr");
  page.allowed.add(422);
  await button(page, "Add several").click();
  await dialog(page).getByLabel("People", { exact: true }).fill("Name\tEmail\tRole\tID\nHoda List\thoda@example.com\tTeam lead\tH1\nTwin List\tHODA@example.com\tagent\tH2");
  await button(dialog(page), "Add 2 people").click();
  await expect(dialog(page)).toContainText("This email is twice in the list");
  await dialog(page).getByLabel("People", { exact: true }).fill("Name\tEmail\tRole\tID\nHoda List\thoda@example.com\tTeam lead\tH1\nTwin List\ttwin@example.com\tagent\tH2");
  await button(dialog(page), "Add 2 people").click();
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, "Hoda List")).toContainText("Team lead");

  await go(page, "/time#tasks");
  await button(page, "Give to several").click();
  await dialog(page).getByRole("checkbox", { name: "Hoda List" }).check();
  await dialog(page).getByRole("checkbox", { name: "Twin List" }).check();
  await submit(page, { Task: "Check the fridge" });
  await expect(row(page, "Check the fridge")).toHaveCount(2);
  await expect(row(page, "Check the fridge").filter({ hasText: "Hoda List" })).toBeVisible();
  await button(row(page, "Check the fridge").filter({ hasText: "Hoda List" }), "Email about Check the fridge").click();
  await expect(field(dialog(page), "To")).toHaveValue("hoda@example.com");
  await expect(field(dialog(page), "Message")).toHaveValue(/Hi Hoda List/);
  await page.keyboard.press("Escape");
  await button(page, "Add a task").click();
  await submit(page, { Task: "Nobody has this" });

  await go(page, "/hr");
  await button(page, "Team Intelligence").click();
  const window = dialog(page);
  await button(window, "Run").click();
  await expect(window).toContainText("The team is steady.");
  await page.screenshot({ path: "screens/team_intelligence.png" });
  await button(window, "Workload").click();
  await button(window, "Run").click();
  await expect(window).toContainText("Hoda List");
  await button(window, "Share out tasks").click();
  await button(window, "Run").click();
  await button(window, "Give it").first().click();
  await expect(window).toContainText("Given");
  await button(window, "Sum up a talk").click();
  await window.getByLabel("Discussion").fill("We agreed that the shop opens at nine.");
  await button(window, "Run").click();
  await expect(window).toContainText("The shop opens at nine.");
  await button(window, "Close").click();
  if (await button(window, "Discard").isVisible()) await button(window, "Discard").click();
  await expect(window).toBeHidden();

  await button(page, "Delete Hoda List").click();
  await expect(dialog(page)).toContainText("open tasks belong to this person");
  await submit(page, { "Who takes the open tasks": "Twin List" });
  await expect(row(page, "Hoda List")).toHaveCount(0);
  await page.screenshot({ path: "screens/team_employees.png", fullPage: true });
});

test("companies that people recommend", async ({ open }) => {
  const staff = await open("hands-staff");
  await go(staff, "/hr#companies");
  await button(staff, "Add a company").first().click();
  await submit(staff, { Company: "Delta Foods", "Recommended by": "Hoda", Reward: "500" });
  await expect(kpi(staff, "Rewards earned")).toContainText("0");
  await button(row(staff, "Delta Foods"), "Mark as won").click();
  await expect(row(staff, "Delta Foods")).toContainText("Won");
  await expect(kpi(staff, "Success rate")).toContainText("100%");
  await expect(kpi(staff, "Rewards earned")).toContainText("500");
  await expect(panel(staff, "Who recommends most")).toContainText("Hoda");
  const page = await open("hands");
  await go(page, "/hr#access");
  await expect(page.getByText("hands-staff@example.com")).toBeVisible();
});

test("the team on a phone, in Arabic", async ({ open }) => {
  const page = await open("people", { ...PHONE, lang: "ar" });
  for (const tab of ["employees", "leaves", "companies", "access"]) {
    await go(page, `/hr#${tab}`);
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), tab).toBeLessThanOrEqual(1);
    await page.screenshot({ path: `screens/team_phone_${tab}.png`, fullPage: true });
  }
});
