import { api, button, csv, dialog, expect, field, fill, go, kpi, needs, panel, remove, row, search, submit, test, toast, day, shownDay } from "./kit.mjs";

const stage = (page, name) => page.getByRole("region", { name, exact: true });

test("contacts: add, refuse, edit, search, filter, export, delete", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales#contacts");
  await expect(page.getByText("No contacts yet.")).toBeVisible();
  await button(page, "Add a contact").first().click();
  await needs(page, "Name");
  page.allowed.add(422);
  await submit(page, { Name: "Hana Omar", Email: "hana@home" }, { error: "valid email address" });
  await submit(page, { Email: "hana@example.com", Company: "Blue Door", Phone: "+20 100 111 2222", Source: "Referral", Notes: "Met at the fair" });
  await expect(row(page, "Hana Omar")).toContainText("Blue Door");
  await expect(row(page, "Hana Omar")).toContainText("Referral");
  for (const [name, status] of [["كريم سعيد", "Customer"], ["=1+1 Trading", "Inactive"]]) {
    await button(page, "Add a contact").click();
    await submit(page, { Name: name, Status: status });
    await expect(row(page, name)).toContainText(status);
  }
  await button(page, "Edit Hana Omar").click();
  await expect(field(dialog(page), "Notes")).toHaveValue("Met at the fair");
  await submit(page, { Company: "", Phone: "+20 100 999 8888", Status: "Customer" });
  await expect(row(page, "Hana Omar")).toContainText("+20 100 999 8888");
  await expect(row(page, "Hana Omar")).not.toContainText("Blue Door");
  await page.reload();
  await expect(row(page, "Hana Omar")).toContainText("Customer");

  await search(page, "كريم");
  await expect(row(page, "Hana Omar")).toHaveCount(0);
  await expect(row(page, "كريم سعيد")).toBeVisible();
  await search(page, "nobody at all");
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();
  await search(page, "");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Inactive" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(row(page, "=1+1 Trading")).toBeVisible();
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await page.getByRole("combobox", { name: "Source" }).selectOption({ label: "Referral" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Source" }).selectOption("");
  await expect(page.locator("tbody tr")).toHaveCount(3);

  const text = await csv(page);
  expect(text.split("\r\n")).toHaveLength(4);
  expect(text).toContain("كريم سعيد");
  // A cell that starts like a formula must not run in a spreadsheet.
  expect(text).toContain(`"'=1+1 Trading"`);

  await remove(page, "Delete =1+1 Trading");
  await expect(row(page, "=1+1 Trading")).toHaveCount(0);
});

test("contacts: bring in everyone from the inbox, once", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales#contacts");
  await button(page, "From the inbox").click();
  await toast(page, "1 contacts added from the inbox.");
  await expect(row(page, "Mona Adel")).toContainText("WhatsApp");
  await button(page, "From the inbox").click();
  await toast(page, "0 contacts added from the inbox.");
  await expect(row(page, "Mona Adel")).toHaveCount(1);
});

test("contact page: details and every kind of activity", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales#contacts");
  await button(page, "Hana Omar").click();
  await expect(page.getByRole("link", { name: "hana@example.com" })).toHaveAttribute("href", "mailto:hana@example.com");
  await expect(page.getByText("Nothing written yet.")).toBeVisible();
  for (const kind of ["Note", "Call", "Meeting", "Email"]) {
    await fill(panel(page, "Activity"), { Type: kind, "What happened?": `Something by ${kind}` });
    await button(page, "Add").click();
    await expect(page.locator("li").filter({ hasText: `Something by ${kind}` })).toContainText(`${kind} ·`);
    await expect(field(page, "What happened?")).toHaveValue("");
  }
  await button(page, "Back").click();
  await expect(row(page, "Hana Omar")).toBeVisible();
});

test("deals: add, move by list and by hand, totals of each stage", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales");
  await expect(page.getByText("No deals yet.")).toBeVisible();
  await button(page, "Add a deal").click();
  await needs(page, "Deal");
  page.allowed.add(422);
  await submit(page, { Deal: "Office coffee", Value: "-5" }, { error: /0/ });
  await submit(page, { Value: "12000", Contact: "Hana Omar", "Expected close": day(10), Stage: "Qualified", Owner: "Admin sell" });
  await expect(stage(page, "Qualified")).toContainText("EGP 12,000");
  await expect(stage(page, "Qualified")).toContainText(shownDay(10));
  await expect(stage(page, "Qualified")).toContainText("Hana Omar");
  for (const [title, value] of [["Opening event", "8000.50"], ["Small order", "500"]]) {
    await button(page, "Add a deal").click();
    await submit(page, { Deal: title, Value: value });
  }
  await expect(stage(page, "New")).toContainText("EGP 8,500.5");
  await page.getByLabel("Stage of Opening event").selectOption({ label: "Won" });
  await expect(stage(page, "Won")).toContainText("Opening event");
  await expect(stage(page, "New")).toContainText("EGP 500");
  await stage(page, "New").locator("li").filter({ hasText: "Small order" }).dragTo(stage(page, "Lost"));
  await expect(stage(page, "Lost")).toContainText("Small order");
  await page.reload();
  await expect(stage(page, "Lost")).toContainText("Small order");
  await expect(stage(page, "Won")).toContainText("EGP 8,000.5");
});

test("deal page: edit, activity, advice, and what a failing AI shows", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales");
  await button(page, "Office coffee").click();
  await button(page, "Edit").click();
  await expect(field(dialog(page), "Contact")).toHaveValue(/.+/);
  await submit(page, { Value: "15000", Notes: "They want decaf too" });
  await expect(page.getByText("EGP 15,000")).toBeVisible();
  await expect(page.getByText("They want decaf too")).toBeVisible();
  await fill(page, { Type: "Call", "What happened?": "Asked for a sample" });
  await button(page, "Add").click();
  await expect(page.getByText("Asked for a sample")).toBeVisible();
  await button(page, "Suggest the next step").click();
  await expect(page.getByText("Call about Office coffee")).toBeVisible();
  await expect(page.getByText("Hello Hana Omar, shall we talk tomorrow?")).toBeVisible();
  await button(page, "Edit").click();
  await submit(page, { Notes: "AI-BREAKS" });
  await expect(page.getByText("AI-BREAKS")).toBeVisible();
  page.allowed.add(502);
  await button(page, "Suggest the next step").click();
  await toast(page, "The model is overloaded");
  await button(page, "Edit").click();
  await submit(page, { Notes: "" });
  await expect(page.getByText("AI-BREAKS")).toHaveCount(0);
});

test("forecast: numbers follow the deals", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales#forecast");
  await expect(kpi(page, "Open deals")).toContainText("EGP 15,000");
  await expect(kpi(page, "Open deals")).toContainText("1 deals");
  await expect(kpi(page, "Won this month")).toContainText("EGP 8,000.5");
  await expect(kpi(page, "Win rate")).toContainText("50%");
  // A qualified deal counts for 30% of its value.
  await expect(panel(page, "Expected income by month")).toContainText("EGP 4,500");
  await page.getByRole("tab", { name: "Pipeline" }).click();
  await page.getByLabel("Stage of Office coffee").selectOption({ label: "Negotiation" });
  await expect(stage(page, "Negotiation")).toContainText("Office coffee");
  await page.getByRole("tab", { name: "Forecast" }).click();
  await expect(panel(page, "Expected income by month")).toContainText("EGP 10,500");
});

test("a long list has pages, and the export has all of them", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/sales#contacts");
  await expect(page.locator("tbody tr").first()).toBeVisible();
  for (let i = 0; i < 60; i++) await api(page, "POST", "/api/records/contacts", { name: `Person ${String(i).padStart(2, "0")}`, company: "Many" });
  await page.reload();
  await expect(page.locator("tbody tr")).toHaveCount(50);
  await expect(button(page, "Previous page")).toBeDisabled();
  await button(page, "Next page").click();
  await expect(page.locator("tbody tr")).toHaveCount(13);
  await expect(button(page, "Next page")).toBeDisabled();
  await button(page, "Previous page").click();
  await expect(page.locator("tbody tr")).toHaveCount(50);
  await search(page, "Many");
  await expect(page.getByText("1 / 2")).toBeVisible();
  expect((await csv(page)).split("\r\n")).toHaveLength(61);
});

test("an ordinary member works in Sales too", async ({ open }) => {
  const page = await open("sell-staff");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: "Staff contact" });
  await expect(row(page, "Staff contact")).toBeVisible();
  await remove(page, "Delete Staff contact");
  await expect(row(page, "Staff contact")).toHaveCount(0);
});
