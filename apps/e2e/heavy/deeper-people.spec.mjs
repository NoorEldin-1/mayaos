import { api, button, day, dialog, expect, field, go, kpi, panel, row, submit, test, toast } from "./kit.mjs";

test("project: hours from the timer, an invoice, and the week as a sheet", async ({ open }) => {
  const page = await open("crew");
  await go(page, "/time#projects");
  await button(page, "Add a project").first().click();
  await submit(page, { "Project name": "Menu design", "Hours agreed": 10, "Price of an hour": 200 });
  await api(page, "POST", "/api/time/entries", { description: "Sketches", project: "Menu design", billable: true, started_at: new Date(Date.now() - 3 * 3_600_000).toISOString(), ended_at: new Date(Date.now() - 1_800_000).toISOString() });
  await page.reload();
  await expect(row(page, "Menu design")).toContainText("2.5 / 10");
  await page.screenshot({ path: "screens/deep_projects.png", fullPage: true });
  await button(row(page, "Menu design"), "Invoice the hours").click();
  await expect(page).toHaveURL(/finance#invoices/);
  await expect(row(page, "Menu design")).toContainText("Draft");
  await go(page, "/time#timesheet");
  await expect(page.locator("main table")).toContainText("Menu design");
  await page.screenshot({ path: "screens/deep_timesheet.png", fullPage: true });
});

test("task: steps, repeat, comments and the board", async ({ open }) => {
  const page = await open("crew");
  await go(page, "/time#tasks");
  await button(page, "Add a task").first().click();
  const d = dialog(page);
  await button(d, "Add a step").click();
  await d.getByRole("textbox", { name: "Step 1", exact: true }).fill("Empty the tank");
  await submit(page, { Task: "Clean the machine", Due: `${day(1)}T10:00`, Repeats: "Every week" });
  await expect(row(page, "Clean the machine")).toContainText("0/1");
  await button(page, "Comments on Clean the machine").click();
  await field(d, "Comment").fill("Use the soft brush");
  await button(d, "Add comment").click();
  await expect(d.locator("li")).toContainText("Use the soft brush");
  await page.keyboard.press("Escape");
  await button(page, "Board").click();
  const column = (name) => page.getByRole("region", { name, exact: true });
  await expect(column("To do")).toContainText("Clean the machine");
  await page.getByLabel("Move Clean the machine").selectOption({ label: "Done" });
  await expect(column("Done")).toContainText("Clean the machine");
  // Its next turn is already waiting.
  await expect(column("To do")).toContainText("Clean the machine");
  await page.screenshot({ path: "screens/deep_board.png", fullPage: true });
});

test("a new person: first steps, attendance, payslip, papers and a shared review", async ({ open }) => {
  const page = await open("crew");
  await go(page, "/hr");
  await button(page, "Add an employee").first().click();
  const d = dialog(page);
  await button(d, "Add a step").click();
  await d.getByRole("textbox", { name: "Step 1", exact: true }).fill("Sign the contract");
  await button(d, "Use this list for new employees").click();
  await toast(page, "New employees will start with this list.");
  await submit(page, { Name: "Ali Hassan", "Monthly salary": 3000 });
  await expect(row(page, "Ali Hassan")).toContainText("0/1");
  await api(page, "POST", "/api/records/employees", { name: "Mona Adel", salary: 1000 });

  await go(page, "/hr#attendance");
  await button(page, "Enter a day").click();
  await submit(page, { Employee: "Mona Adel", Came: `${day(-1)}T09:00`, Left: `${day(-1)}T17:00` });
  await expect(row(page, "Mona Adel").first()).toBeVisible();
  await page.screenshot({ path: "screens/deep_attendance.png", fullPage: true });

  await go(page, "/hr#payslips");
  await button(page, "Prepare the payslips").click();
  await button(page, "Change Ali Hassan").click();
  await button(d, "Add a line").click();
  await d.getByRole("textbox", { name: "What for" }).fill("Season");
  await d.getByRole("spinbutton", { name: "Sum" }).fill("500");
  await submit(page);
  await expect(row(page, "Ali Hassan")).toContainText("EGP 3,500");
  await page.screenshot({ path: "screens/deep_payslips.png", fullPage: true });
  await button(page, "Pay the month").click();
  await button(d, "Pay").click();
  await expect(row(page, "Ali Hassan")).toContainText("Paid");
  await go(page, "/finance#expenses");
  await expect(row(page, "Salaries")).toContainText("4,500");

  await go(page, "/hr#papers");
  await button(page, "Add a paper").first().click();
  await submit(page, { Employee: "Ali Hassan", Paper: "Health certificate", "Ends on": day(5) });
  await expect(row(page, "Health certificate")).toContainText("Soon");
  await go(page, "/hr#reviews");
  await button(page, "Write a review").first().click();
  await d.getByRole("group", { name: "Quality of work" }).getByRole("button", { name: "4" }).click();
  await submit(page, { Employee: "Ali Hassan", Period: "2026", "What went well": "Careful", "Show it to the person": true });
  await expect(row(page, "2026")).toContainText("4.0");

});

test("My file: check in and out", async ({ open }) => {
  const page = await open("crew");
  await go(page, "/hr");
  await button(page, "Add an employee").first().click();
  await submit(page, { Name: "The boss", "MayaOS account": "Admin crew" });
  await go(page, "/hr#me");
  await button(page, "Check in").click();
  await button(page, "Check out").click();
  await expect(button(page, "Check in")).toBeVisible();
  page.allowed.add(422);
  await button(page, "Check in").click();
  await toast(page, "You already checked in today.");
});

test("job page: a stranger applies on a phone", async ({ open }) => {
  const page = await open("crew");
  await go(page, "/hr#hiring");
  await button(page, "Add a job").first().click();
  await submit(page, { "Job title": "Barista", "Open a page where people apply": true });
  const { slug } = (await api(page, "GET", "/api/records/jobs")).data[0];
  const phone = await open(null, { ip: "203.0.113.30", viewport: { width: 360, height: 640 }, isMobile: true, lang: "ar" });
  await phone.goto(`/job/${slug}`);
  await phone.getByLabel("الاسم").fill("ليلى سمير");
  await phone.getByLabel("البريد الإلكتروني").fill("laila@example.com");
  await phone.getByLabel("خبراتك").fill("خمس سنوات في المقاهي");
  await phone.screenshot({ path: "screens/deep_job_phone.png", fullPage: true });
  await button(phone, "إرسال الطلب").click();
  await expect(phone.getByText("وصلنا طلبك")).toBeVisible();
  await button(page, "Barista").click();
  await expect(row(page, "ليلى سمير")).toContainText("Job page");
});

test("support: ready reply, tags, merge, article, rating and performance", async ({ open }) => {
  const page = await open("desk");
  await go(page, "/support#macros");
  await button(page, "Add a ready reply").first().click();
  await submit(page, { "Short name": "Delivery time", "The reply": "Hello {{name}}, two days." });
  await api(page, "POST", "/api/support/tickets", { subject: "Where is it?", body: "I wait", contact_name: "Sara" });
  await api(page, "POST", "/api/support/tickets", { subject: "Hello again", body: "Still waiting", contact_name: "Sara" });
  await go(page, "/support");
  await button(page, "#1 Where is it?").click();
  await page.getByLabel("Ready replies", { exact: true }).selectOption({ label: "Delivery time" });
  await expect(page.locator("main textarea").first()).toHaveValue("Hello Sara, two days.");
  await button(page, "Keep reply").click();
  await expect(page.locator("main")).toContainText("Hello Sara, two days.");
  await page.getByLabel("New tag", { exact: true }).fill("delivery");
  await button(page, "Add the tag").click();
  await expect(button(page, "Remove tag delivery")).toBeVisible();
  await button(page, "Merge another ticket").click();
  await dialog(page).locator("select").selectOption({ index: 1 });
  await submit(page);
  await expect(page.locator("main")).toContainText("Still waiting");
  await page.locator("main label", { hasText: "Status" }).locator("select").selectOption({ label: "Solved" });
  await button(page, "Make an article of it").click();
  await expect(field(dialog(page), "Question or title")).toHaveValue("About: Where is it?");
  await submit(page, { Published: true });
  await button(page, "Ask for a rating").click();
  await expect(page.getByRole("link", { name: /\/rate\// })).toBeVisible();
  await page.screenshot({ path: "screens/deep_ticket.png", fullPage: true });
  const { rate_slug } = (await api(page, "GET", "/api/records/tickets?tag=delivery")).data[0];
  const visitor = await open(null, { ip: "203.0.113.31" });
  await visitor.goto(`/rate/${rate_slug}`);
  await button(visitor, "4 of 5").click();
  await visitor.getByLabel("Anything to add?").fill("Quick answer");
  await button(visitor, "Send").click();
  await expect(visitor.getByText("Thank you for telling us.")).toBeVisible();
  await go(page, "/support#team");
  await expect(kpi(page, "Rating").first()).toContainText("4");
  await expect(panel(page, "What customers said")).toContainText("Quick answer");
  await submitPanel(page, "First answer within (hours)", { Urgent: 1 });
  await toast(page, "Saved.");
  await page.screenshot({ path: "screens/deep_team.png", fullPage: true });
});

async function submitPanel(page, title, values) {
  for (const [label, value] of Object.entries(values)) await field(panel(page, title), label).fill(String(value));
  await button(panel(page, title), "Save").click();
}

test("help page: what was not found becomes an article", async ({ open }) => {
  const page = await open("desk");
  await go(page, "/support");
  const { slug } = await api(page, "PUT", "/api/business-settings", { help_enabled: true });
  const visitor = await open(null, { ip: "203.0.113.32" });
  await visitor.goto(`/help/${slug}`);
  const missed = visitor.waitForResponse((r) => r.url().endsWith("/missed"));
  await visitor.getByRole("searchbox").fill("gift cards");
  await missed;
  await go(page, "/support#articles");
  await expect(panel(page, "Searched for, and not found")).toContainText("gift cards");
  await button(page, "Answer it").click();
  await submit(page, { Answer: "Yes, at the shop." });
  await expect(panel(page, "Searched for, and not found")).toHaveCount(0);
});

test("contract: from a template to a signature, then renewed", async ({ open }) => {
  const page = await open("deed");
  await go(page, "/legal-advisor#templates");
  await button(page, "Add three ready ones").click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await button(row(page, "Confidentiality agreement"), "Use").click();
  await submit(page, { Title: "NDA with Blue Door", "Other party": "Blue Door", "our company": "Studio deed", "other party": "Blue Door", subject: "beans", duration: "two years" });
  await expect(page.getByLabel("Document text")).toHaveValue(/Studio deed and Blue Door/);
  page.allowed.add(422);
  await button(page, "Make a signing link").click();
  await toast(page, "Fill in the parts between brackets first.");
  const text = await page.getByLabel("Document text").inputValue();
  await page.getByLabel("Document text").fill(text.replace("{{start date}}", "1 January").replace("{{country}}", "Egypt"));
  await button(page, "Save text").click();
  await button(page, "Compare with text 1").click();
  await expect(dialog(page)).toContainText("1 January");
  await page.screenshot({ path: "screens/deep_compare.png" });
  await page.keyboard.press("Escape");
  await button(page, "Add a date").click();
  await submit(page, { "What must be done": "Return the samples", By: day(3) });
  await button(page, "Make a signing link").click();
  await expect(page.getByText("Not opened yet.")).toBeVisible();
  const document = (await api(page, "GET", "/api/records/documents?q=NDA")).data[0];
  const phone = await open(null, { ip: "203.0.113.33", viewport: { width: 360, height: 640 }, isMobile: true });
  await phone.goto(`/contract/${document.slug}`);
  await phone.getByLabel("Your full name").fill("Omar Ali");
  await phone.getByLabel("I read all of it and I agree").check();
  await phone.screenshot({ path: "screens/deep_contract_phone.png", fullPage: true });
  await button(phone, "I accept").click();
  await expect(phone.getByText("Accepted by Omar Ali").first()).toBeVisible();
  await go(page, "/legal-advisor#dates");
  await expect(panel(page, "What must be done")).toContainText("Return the samples");
  await go(page, "/legal-advisor");
  await expect(row(page, "NDA with Blue Door")).toContainText("Signed");
  await button(page, "NDA with Blue Door").click();
  await expect(panel(page, "Signing")).toContainText("Omar Ali");
  await page.screenshot({ path: "screens/deep_contract.png", fullPage: true });
  await button(page, "Renew").click();
  await submit(page);
  await expect(button(page, "Open the document before this one")).toBeVisible();
});
