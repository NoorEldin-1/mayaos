// The approvals, the numbers and the settings of the operations hub.
import { act, api, button, dialog, expect, field, fill, go, job, kpi, panel, PHONE, submit, test, toast } from "./kit.mjs";

const card = (page, text) => page.locator("li").filter({ hasText: text }).filter({ has: page.getByRole("button") });
const hub = (page) => api(page, "GET", "/api/operations/hub");

test("approve, reject, undo and try again", async ({ open }) => {
  const page = await open("hub-manager");
  await go(page, "/operations-hub");
  await expect(kpi(page, "Waiting for approval")).toContainText("3");
  await expect(panel(page, "Decide first")).toContainText("Call Mona about the late delivery");
  await button(page, "See all").click();
  const waiting = panel(page, "Waiting for your decision");
  await expect(waiting.getByRole("heading", { level: 3 }).first()).toHaveText("Call Mona about the late delivery");
  const first = card(page, "Call Mona about the late delivery");
  await expect(first).toContainText("Urgent");
  await expect(first).toContainText("The delivery was late again, please help");
  await expect(first).toContainText("90% sure · 90% sensitive");
  await expect(first.getByRole("link", { name: "Open the conversation" })).toHaveAttribute("href", /conversation=/);

  await button(page, "Approve: Call Mona about the late delivery").click();
  await toast(page, "Approved and done.");
  await expect(first.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  const { data: tasks } = await api(page, "GET", "/api/records/tasks?q=Call%20Mona");
  expect(tasks).toHaveLength(1);

  await button(page, "Reject: Offer a discount").click();
  await submit(page, { "Why (optional)": "We never discount" });
  await toast(page, "Rejected. Nothing was done.");
  await expect(panel(page, "Decisions")).toContainText("We never discount");
  expect((await api(page, "GET", "/api/records/tasks?q=Offer")).data).toHaveLength(0);

  await button(page, "Undo: Call Mona about the late delivery").click();
  await toast(page, "cannot be taken back");
  await expect(panel(page, "Decisions")).toContainText("Taken back");

  await button(page, "Try again: Asks for the price list").click();
  await toast(page, "It worked this time.");
  await expect(panel(page, "Did not work")).toHaveCount(0);
  expect((await hub(page)).stats).toMatchObject({ in_queue: 1, approved: 1, rejected: 1 });
});

test("a member looks on, and somebody else was faster", async ({ open }) => {
  const staff = await open("hub-staff");
  await go(staff, "/operations-hub#approvals");
  await expect(staff.getByText("A shift manager or an admin decides.")).toBeVisible();
  await expect(staff.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await expect(staff.getByRole("tab", { name: "AI hub" })).toHaveCount(0);

  const page = await open("hub");
  await go(page, "/operations-hub#approvals");
  await expect(button(page, "Approve: Invoice #7 of Acme is 31 days late")).toBeVisible();
  const { approvals } = await hub(page);
  await api(page, "POST", "/api/app/operations-hub/run", { action: "decide", input: { intake_id: approvals[0].id, decision: "reject", decision_token: "other" } });
  page.allowed.add(409);
  await button(page, "Approve: Invoice #7 of Acme is 31 days late").click();
  await toast(page, "Somebody already decided about this.");
  await expect(page.getByText("There is nothing to approve.")).toBeVisible();
});

test("numbers, and who is writing", async ({ open }) => {
  const page = await open("hub");
  await go(page, "/operations-hub#numbers");
  const chart = panel(page, "Messages and tasks");
  await expect(chart).toContainText("Read by the hub");
  for (const name of ["24 hours", "30 days", "90 days"]) {
    await button(page, name).click();
    await expect(button(page, name)).toHaveAttribute("aria-pressed", "true");
    await expect(chart.locator("dl")).toContainText("4");
  }
  await expect(panel(page, "Why messages were stopped, last 30 days")).toContainText("The hub was off");
  await field(page, "Message to read").fill("Where is my order?");
  await button(page, "Read it").click();
  await expect(page.getByRole("status").filter({ hasText: "80% sure" })).toContainText("Customer");
  await button(page, "Tag the next 25 conversations").click();
  await toast(page, "1 of 1 conversations have a tag now.");
});

test("settings: change, keep, refuse, switch off", async ({ open }) => {
  const page = await open("hub");
  await go(page, "/operations-hub#hub");
  await expect(button(page, "Save")).toBeDisabled();
  await page.getByText("The hub is on").click();
  await page.getByText("Strict", { exact: true }).click();
  await expect(page.getByRole("slider")).toBeDisabled();
  await page.getByLabel("Email", { exact: true }).check();
  await fill(page, { "Words that must not be in a reply, one on each line": "competitor\n\ncheap", "Most messages before a pause": 40 });
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await expect(button(page, "Save")).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("radio", { name: /Strict/ })).toBeChecked();
  expect((await hub(page)).settings).toMatchObject({ is_enabled: true, ops_mode: "strict", anti_loop_max_intakes: 40, blocked_reply_patterns: ["competitor", "cheap"], enabled_channels: expect.arrayContaining(["email", "whatsapp"]) });

  await fill(page, { "Most messages before a pause": 0 });
  await button(page, "Save").click();
  await expect(field(page, "Most messages before a pause")).toHaveJSProperty("validity.valid", false);
  await fill(page, { "Most messages before a pause": 40 });

  await page.getByText("The hub is on").click();
  await button(page, "Save").click();
  await button(dialog(page), "Cancel").click();
  expect((await hub(page)).settings.is_enabled).toBe(true);
  await button(page, "Save").click();
  await button(dialog(page), "Switch it off").click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(async () => (await hub(page)).settings.is_enabled).toBe(false);
});

test("a customer orders in the chat, and the order leads back to the conversation", async ({ open }) => {
  const page = await open("trade");
  await go(page, "/operations-hub#hub");
  await page.getByText("The hub is on").click();
  await page.getByText("Take orders in the chat").click();
  await button(page, "Save").click();
  await expect.poll(async () => (await hub(page)).settings).toMatchObject({ is_enabled: true, chat_orders_enabled: true });
  await api(page, "POST", "/api/app/catalog/run", { action: "product.create", input: { input: { kind: "physical", name: "Nile mug", sku: "MUG-1", price: 40, balance: 5 } } });

  let n = 0;
  const writes = (text) => job("meta-webhook", {
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "wa-trade" }, contacts: [{ wa_id: "201055500066", profile: { name: "Basma" } }], messages: [{ id: `wamid.trade${++n}`, from: "201055500066", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }],
  });
  const answer = async (text) => {
    const { conversations } = await api(page, "GET", "/api/inbox/conversations");
    const id = conversations.find((c) => c.contact_name === "Basma")?.id;
    const { messages } = id ? await api(page, "GET", `/api/inbox/conversations/${id}/messages`) : { messages: [] };
    return messages.some((m) => m.direction === "out" && m.body?.includes(text));
  };
  writes("I want to buy 2 Nile mug");
  await expect.poll(() => answer("Nile mug × 2 — 40"), { timeout: 45_000 }).toBe(true);
  expect((await act(page, "order.list")).items).toHaveLength(0);
  // There is no WhatsApp here, so the answer cannot be delivered and a person is asked to take over. They give it back to the agent.
  const basma = async () => (await api(page, "GET", "/api/inbox/conversations")).conversations.find((c) => c.contact_name === "Basma");
  await expect.poll(async () => (await basma()).ai_handover, { timeout: 30_000 }).toContain("could not be delivered");
  await api(page, "PATCH", `/api/inbox/conversations/${(await basma()).id}/agent`, { paused: false });
  expect((await basma()).ai_handover).toBeNull();
  writes("yes, place it");
  await expect.poll(() => answer("Your order is confirmed"), { timeout: 45_000 }).toBe(true);

  const { items: [order] } = await act(page, "order.list");
  await go(page, `/products?order=${order.id}#orders`);
  await expect(page.getByText("From chat")).toBeVisible();
  await expect(page.getByText("5 Nile St, Cairo")).toBeVisible();
  await page.getByRole("link", { name: "Open the conversation" }).click();
  await expect(page).toHaveURL(/\/inbox\?conversation=/);
  await expect(page.getByText("Order number:").first()).toBeVisible();
});

test("Arabic on a small phone", async ({ open }) => {
  const page = await open("hub", { lang: "ar", ...PHONE });
  for (const [tab, text] of [["approvals", "القرارات"], ["numbers", "الرسائل والمهام"], ["hub", "الحدود"]]) {
    await go(page, `/operations-hub#${tab}`);
    await expect(page.getByRole("heading", { name: text, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
});
