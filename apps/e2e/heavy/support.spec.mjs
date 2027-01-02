import { button, dialog, expect, fill, go, kpi, needs, panel, remove, row, search, submit, sure, test, toast, holds } from "./kit.mjs";

const side = (page, label) => page.locator("label").filter({ hasText: label }).getByRole("combobox");
let help;

test("articles: write, draft, edit, search, delete", async ({ open }) => {
  const page = await open("care");
  await go(page, "/support#articles");
  await button(page, "Write an article").first().click();
  await needs(page, "Question or title");
  await submit(page, { "Question or title": "How long is delivery?", Answer: "Two days inside Cairo." });
  await expect(row(page, "How long is delivery?")).toContainText("Published");
  for (const name of ["Secret draft", "Mistake"]) {
    await button(page, "Write an article").click();
    await submit(page, { "Question or title": name, Answer: "Not for customers", Published: false });
  }
  await expect(row(page, "Secret draft")).toContainText("Draft");
  await button(page, "How long is delivery?").click();
  await submit(page, { Answer: "One day inside Cairo." });
  await remove(page, "Delete Mistake");
  await search(page, "one day");
  await expect(page.locator("tbody tr")).toHaveCount(1);
});

test("help page: open it, a visitor searches, reads, writes; then close it", async ({ open }) => {
  const page = await open("care");
  await go(page, "/support#help");
  await button(page, "Open the page").click();
  const link = page.getByRole("link", { name: /\/help\// });
  help = await link.getAttribute("href");
  await button(page, "Copy link").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(help);

  const visitor = await open(null);
  await visitor.goto(help);
  await expect(visitor.getByText("Secret draft")).toHaveCount(0);
  await visitor.getByText("How long is delivery?").click();
  await expect(visitor.getByText("One day inside Cairo.")).toBeVisible();
  await visitor.getByLabel("Search the answers").fill("zebra");
  await expect(visitor.getByText("No answer matches. Write to us below.")).toBeVisible();
  await visitor.getByLabel("Search the answers").fill("delivery");
  await expect(visitor.getByText("How long is delivery?")).toBeVisible();
  visitor.allowed.add(422);
  await fill(visitor, { Name: "Dina", Email: "dina@home", Subject: "Where is my order?", Message: "It is late. How long is delivery?" });
  await button(visitor, "Send").click();
  await expect(visitor.getByText(/valid email/)).toBeVisible();
  await fill(visitor, { Email: "dina@example.com" });
  await button(visitor, "Send").click();
  await expect(visitor.getByText("We received your request. Its number is 1.")).toBeVisible();

  await page.getByRole("tab", { name: "Tickets" }).click();
  await expect(row(page, "#1 Where is my order?")).toContainText("Dina");
  await page.getByRole("tab", { name: "Articles" }).click();
  await expect(row(page, "How long is delivery?").locator("td").nth(2)).toHaveText("1");
  await page.getByRole("tab", { name: "Help page" }).click();
  await button(page, "Close the page").click();
  await sure(page, "Close the page");
  await expect(button(page, "Open the page")).toBeVisible();
  visitor.allowed.add(404);
  await visitor.goto(help);
  await expect(visitor.getByText("This page is not available.")).toBeVisible();
  // The address stays the same when it is opened again.
  await button(page, "Open the page").click();
  await expect(link).toHaveAttribute("href", help);
});

test("ticket: suggest, note, reply, owner, priority, status, and the numbers", async ({ open }) => {
  const page = await open("care");
  await go(page, "/support");
  await expect(kpi(page, "Open")).toContainText("1");
  await expect(kpi(page, "No owner")).toContainText("1");
  await button(page, "#1 Where is my order?").click();
  await expect(page.getByText("It is late")).toBeVisible();
  await expect(button(page, "Save as note")).toBeDisabled();
  await page.getByLabel("Write a reply").fill("Ask the courier");
  await button(page, "Save as note").click();
  await expect(page.getByText("Internal note")).toBeVisible();
  await button(page, "Suggest a reply").click();
  await expect(page.getByLabel("Write a reply")).toHaveValue('Hello Dina, about "Where is my order?": One day inside Cairo.');
  // No mail service is set here, and the screen must say so.
  await expect(page.getByText("There is no way to reach this customer from here")).toBeVisible();
  await button(page, "Keep reply").click();
  await toast(page, "Nothing was sent to the customer.");
  await expect(page.getByText("Answered")).toBeVisible();
  await side(page, "Priority").selectOption({ label: "Urgent" });
  await side(page, "Assigned to").selectOption({ label: "Member care" });
  await side(page, "Status").selectOption({ label: "Solved" });
  await holds(side(page, "Status"), "solved");
  await page.reload();
  await expect(row(page, "#1 Where is my order?")).toContainText("Solved");
  await expect(row(page, "#1 Where is my order?")).toContainText("Urgent");
  await expect(kpi(page, "Open")).toContainText("0");
  await expect(kpi(page, "Average first reply")).toContainText("min");

  const staff = await open("care-staff");
  await go(staff, "/support");
  await button(staff, "#1 Where is my order?").click();
  await side(staff, "Status").selectOption({ label: "Open" });
  await holds(side(staff, "Status"), "open");
});

test("tickets by the team: a contact from the inbox, one ticket for each conversation", async ({ open }) => {
  const page = await open("care");
  await go(page, "/sales#contacts");
  await button(page, "From the inbox").click();
  await expect(row(page, "Mona Adel")).toBeVisible();
  await go(page, "/support");
  await button(page, "Open a ticket").click();
  await needs(page, "Subject");
  await submit(page, { Subject: "Broken cup", "What does the customer say?": "It arrived broken", Contact: "Mona Adel", Priority: "High" });
  await expect(page.getByText("The delivery was late again")).toBeVisible();
  await expect(page.getByText("Your reply goes to the customer in the same conversation.")).toBeVisible();
  await expect(panel(page, "Details")).toContainText("WhatsApp");
  await button(page, "Back").click();
  page.allowed.add(422);
  await button(page, "Open a ticket").click();
  await submit(page, { Subject: "Again", Contact: "Mona Adel" }, { error: "already has an open ticket" });
  await submit(page, { Contact: "", "Or their name": "Walk-in", "And email": "walk@example.com" });
  await expect(panel(page, "Details")).toContainText("walk@example.com");
  await button(page, "Back").click();
  await page.getByRole("combobox", { name: "Priority" }).selectOption({ label: "High" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Priority" }).selectOption("");
  await search(page, "3");
  await expect(row(page, "#3 Again")).toBeVisible();
  await remove(page, "Delete Again");
  await expect(row(page, "#3 Again")).toHaveCount(0);
  await expect(dialog(page)).toBeHidden();
});
