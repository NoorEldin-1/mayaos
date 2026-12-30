import { api, button, dialog, expect, go, kpi, panel, PHONE, row, submit, test, toast } from "./kit.mjs";

const select = (page, name) => page.getByRole("combobox", { name, exact: true });
const answer = (page) => page.locator("main [aria-live=polite]").filter({ visible: true });

test("the AI reads a message, and its tools help with the ticket", async ({ open }) => {
  const page = await open("aid");
  await go(page, "/support");
  await button(page, "Read a message").click();
  await submit(page, { "What the customer wrote": "Where is my parcel?", "Their name": "Nour", "Where they wrote": "WhatsApp" });
  await toast(page, "The AI read it: Question, Normal priority.");
  await expect(panel(page, "What the AI understood")).toContainText("Delivery");
  await expect(panel(page, "What the AI understood")).toContainText("95%");
  await expect(panel(page, "How soon")).toContainText("Handle in normal queue order");

  await button(page, "Triage").click();
  await expect(answer(page)).toContainText("/ 100");
  await button(page, "Handoff").click();
  await toast(page, "The summary is ready");
  await expect(answer(page)).toContainText("They wrote about Where is my parcel?");
  await expect(answer(page)).toContainText("Call them today");
  await button(page, "Ask back").click();
  await expect(answer(page)).toContainText("clear enough");
  await button(page, "Missing article").click();
  await expect(answer(page)).toContainText("Times asked: 1.");
  await button(page, "Deadlines").click();
  await expect(answer(page)).toContainText("No open ticket is close to its deadline.");
  await button(page, "Close the result").click();
  await expect(answer(page)).toHaveCount(0);
  await expect(panel(page, "Timeline")).toContainText("Handed over");
  await page.screenshot({ path: "screens/desk_ticket.png", fullPage: true });
});

test("what a customer said elsewhere, solving, and the rating", async ({ open }) => {
  const page = await open("aid");
  await go(page, "/support");
  const { ticket } = await api(page, "POST", "/api/app/support/run", { action: "create_ticket_direct", input: { customer_name: "Hala", message_content: "When does it arrive?" } });
  // The address of a bell.
  await go(page, `/support?ticket=${ticket.id}`);
  await expect(page.getByRole("heading", { name: `#${ticket.number} When does it arrive?` })).toBeVisible();
  await page.getByLabel("What the customer said").fill("Any news about it?");
  await button(page, "Record it").click();
  // Nobody can be reached here, and the screen must say so.
  await toast(page, "the customer was not reached");
  await expect(page.locator("main li").filter({ hasText: "Your order is on its way." })).toContainText("Not delivered.");
  await page.getByLabel("What the customer said").fill("This is unacceptable");
  await button(page, "Record it").click();
  await expect(panel(page, "How soon")).toContainText("Critical");
  await expect(page.locator("main label", { hasText: "Status" }).locator("select")).toHaveValue("escalated");
  await select(page, "Rating").selectOption({ label: "4: good" });
  await button(page, "Solve").click();
  await toast(page, "The ticket is solved.");
  await expect(page.getByText("4 of 5 from the team")).toBeVisible();
  await select(page, "Rating").selectOption({ label: "1: bad" });
  await button(page, "Follow up on the rating").click();
  await toast(page, "the ticket went back to a person");
  await expect(page.getByText("Low CSAT (1/5)")).toBeVisible();

  await button(page, "Back").click();
  await select(page, "Status").selectOption({ label: "Escalated" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(row(page, "When does it arrive?")).toContainText("Critical");
  await button(page, `Edit When does it arrive?`).click();
  await submit(page, { Category: "Courier" });
  await button(page, `#${ticket.number} When does it arrive?`).click();
  await expect(panel(page, "What the AI understood")).toContainText("Courier");
});

test("all tools in one window, and the numbers", async ({ open }) => {
  const page = await open("aid");
  await go(page, "/support#overview");
  await expect(kpi(page, "Escalated").first()).toContainText("1");
  await expect(panel(page, "What they want")).toContainText("Question");
  await expect(panel(page, "Where customers write")).toContainText("WhatsApp");
  await page.screenshot({ path: "screens/desk_overview.png", fullPage: true });
  await api(page, "POST", "/api/app/support/run", { action: "create_ticket_direct", input: { customer_name: "Ziad", message_content: "Where is it now?" } });
  await button(page, "Support Intelligence").click();
  const d = dialog(page);
  await button(d, "Find duplicates").click();
  await button(d, "Run").click();
  await expect(d).toContainText("82% alike");
  await button(d, "Draft a reply").click();
  await d.getByLabel("Ticket to look at").selectOption({ index: 0 });
  await button(d, "Run").click();
  await expect(d).toContainText("a colleague will check");
  await expect(d).toContainText("must be approved before it is sent");
  await page.screenshot({ path: "screens/desk_tools.png" });
  await go(page, "/support#overview");
  await panel(page, "Newest tickets").getByRole("button").first().click();
  await expect(page.getByLabel("Write a reply")).toBeVisible();
});

test("the rules of support: an admin changes them, others read them", async ({ open }) => {
  const page = await open("aid");
  await go(page, "/support#settings");
  await expect(button(page, "Save changes")).toBeDisabled();
  await page.getByLabel("Who answers").selectOption({ label: "Half automatic" });
  await page.getByLabel("Close solved tickets after (hours)").fill("24");
  await page.getByLabel("Tone").selectOption({ label: "Friendly" });
  await page.getByLabel("Telegram").uncheck();
  await button(page, "Save changes").click();
  await toast(page, "Saved.");
  await expect(button(page, "Save changes")).toBeDisabled();
  await page.getByLabel("Support is on").uncheck();
  await button(page, "Save changes").click();
  await expect(dialog(page)).toContainText("Customers get no answers");
  await button(dialog(page), "Cancel").click();
  await button(page, "Undo changes").click();
  await expect(page.getByLabel("Support is on")).toBeChecked();
  await page.reload();
  await expect(page.getByLabel("Who answers")).toHaveValue("semi_auto");
  await expect(page.getByLabel("Close solved tickets after (hours)")).toHaveValue("24");
  await expect(page.getByLabel("Telegram")).not.toBeChecked();
  await page.screenshot({ path: "screens/desk_settings.png", fullPage: true });

  const staff = await open("aid-staff");
  await go(staff, "/support#settings");
  await expect(staff.getByText("Only an admin can change these settings.")).toBeVisible();
  await expect(staff.getByLabel("Who answers")).toBeDisabled();
  await expect(button(staff, "Save changes")).toHaveCount(0);
});

test("on a phone, in Arabic", async ({ open }) => {
  const page = await open("aid", { lang: "ar", ...PHONE });
  const fits = async (name) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} is wider than the phone`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `screens/desk_phone_${name}.png`, fullPage: true });
  };
  await go(page, "/support");
  await expect(button(page, "قراءة رسالة")).toBeVisible();
  await fits("list");
  await go(page, "/support#overview");
  await expect(panel(page, "ماذا يريدون")).toContainText("سؤال");
  await fits("overview");
  await panel(page, "أحدث التذاكر").getByRole("button").first().click();
  await expect(page.getByLabel("اكتب ردًا")).toBeVisible();
  await fits("ticket");
  await go(page, "/support#settings");
  await expect(page.getByLabel("من يرد")).toBeVisible();
  await fits("settings");
});
