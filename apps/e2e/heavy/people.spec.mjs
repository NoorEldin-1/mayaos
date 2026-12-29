import { button, day, dialog, expect, field, go, kpi, needs, panel, remove, row, search, submit, test, toast } from "./kit.mjs";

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
  await submit(staff, { "First day": day(), "Last day": day(9) }, { error: "Only 5 days of annual leave are left." });
  await submit(staff, { "Last day": day(1), Reason: "Family trip" });
  await expect(kpi(staff, "Waiting for an answer")).toContainText("1");
  await ask({ "First day": day(1), "Last day": day(3) }, { error: "There is already a leave in these days." });
  await submit(staff, { Type: "Sick", "First day": day(20), "Last day": day(20) });

  const page = await open("people");
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Leave requests to decide/ })).toContainText("2");
  await go(page, "/hr#leaves");
  const trip = row(page, "Family trip");
  await expect(trip).toContainText("2 days");
  await button(trip, "Approve").click();
  await expect(trip).toContainText("Approved");
  await button(row(page, "Sick"), "Reject").click();
  await expect(row(page, "Sick")).toContainText("Rejected");
  await expect(panel(page, "Annual leave left")).toContainText("3 / 5");
  await button(page, "Enter a leave").click();
  await submit(page, { Employee: "منى السيد", Type: "Unpaid", "First day": day(3), "Last day": day(3) });
  await expect(row(page, "Unpaid")).toContainText("Approved");

  await staff.reload();
  await expect(kpi(staff, "Annual leave left")).toContainText("3");
  await expect(kpi(staff, "Used this year")).toContainText("2");
  await expect(row(staff, "Sick")).toContainText("Rejected");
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
  await page.locator('input[type="date"]').first().fill(day());
  await expect(row(page, "Meeting")).toHaveCount(0);
  await page.locator('input[type="date"]').first().fill(day(-3));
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
