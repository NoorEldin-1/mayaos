// The inbox at work: channels, answers, new messages, who takes care of what, and starting over.
import { api, button, dialog, expect, go, job, needs, PHONE, submit, test, toast } from "./kit.mjs";

const RUN = "**/api/app/operations-hub/run";
const list = (page) => page.getByText("Mona Adel").first();
const composer = (page) => page.locator("textarea").filter({ visible: true }).last();
const whatsapp = (key, id, from, name, text) => job("meta-webhook", {
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: `wa-${key}` }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }],
});
const newMessage = async (page, kind) => {
  await button(page, "New message").first().click();
  await dialog(page).getByRole("button", { name: kind }).click();
};

test("a message comes in, is closed, and opens again when the customer writes", async ({ open }) => {
  const page = await open("talk");
  await go(page, "/inbox");
  await expect(page.getByRole("note").filter({ hasText: "Page talk" })).toContainText("has lost its permission");
  whatsapp("talk", "wamid.talk1", "201055500077", "Writer Wael", "Do you have mugs?");
  await expect(page.getByText("Do you have mugs?").first()).toBeVisible({ timeout: 30_000 });
  await page.getByText("Writer Wael").first().click();
  await expect(composer(page)).toBeVisible();
  await button(page, "Close the conversation").click();
  await toast(page, "Closed");
  await expect(page.getByText("This conversation is closed.")).toBeVisible();
  await expect(composer(page)).toHaveCount(0);
  await button(page, "Filter conversations").click();
  // The first is the state; a label has the same name.
  await button(page, "Closed").first().click();
  await expect(page.getByText("Mona Adel")).toHaveCount(0);
  await expect(page.getByText("Writer Wael").first()).toBeVisible();
  await button(page, "Closed").first().click();
  await page.keyboard.press("Escape");
  whatsapp("talk", "wamid.talk2", "201055500077", "Writer Wael", "Hello?");
  await expect(composer(page)).toBeVisible({ timeout: 30_000 });
  await button(page, "Close the conversation").click();
  await toast(page, "Closed");
  await button(page, "Open it again").first().click();
  await expect(composer(page)).toBeVisible();
});

test("an answer that does not go out says why", async ({ open }) => {
  const page = await open("talk");
  page.allowed.add(502);
  await go(page, "/inbox");
  await list(page).click();
  await composer(page).fill("We are on it");
  await button(page, "Send").last().click();
  await expect(page.getByText("Not delivered — The connection has expired. Reconnect the account to send again.").first()).toBeVisible();
});

test("a new email, somebody added by hand, and a WhatsApp template", async ({ open }) => {
  const page = await open("talk");
  await go(page, "/inbox");
  await newMessage(page, /A new email to any address/);
  await needs(page, "To");
  await submit(page, { To: "ali@example.com", Subject: "Offer", Message: "Dear Ali" });
  // No mailbox is connected here: it is kept with the reason.
  await toast(page, "Not delivered: This channel is not connected yet.");
  await expect(page.getByText("Dear Ali").first()).toBeVisible();
  await expect(page.getByText("Offer", { exact: true }).first()).toBeVisible();

  await newMessage(page, /Somebody who called or came by/);
  await submit(page, { Name: "Walk-in Warda", "How they reached you": "Website or in person", "What they said": "Asked for a catalogue" });
  await toast(page, "Added to the inbox");
  await expect(page.getByText("Asked for a catalogue").first()).toBeVisible();

  await newMessage(page, /An approved template to any number/);
  await expect(dialog(page)).toContainText("WhatsApp is not connected yet.");
  await page.keyboard.press("Escape");
  let asked;
  await page.route(RUN, async (route) => {
    const { action, input } = route.request().postDataJSON();
    if (action === "list_whatsapp_templates") return route.fulfill({ json: { templates: [{ name: "ready", language: "en", category: "UTILITY", body: "Hi {{1}}, order {{2}} is ready", body_variables: 2, sendable: true }] } });
    if (action !== "send_whatsapp") return route.fallback();
    asked = input;
    return route.fulfill({ json: { delivery: "sent", conversation_id: (await api(page, "GET", "/api/inbox/conversations?search=Mona")).conversations[0].id } });
  });
  await newMessage(page, /An approved template to any number/);
  await dialog(page).getByLabel("Blank 1").fill("Sara");
  await dialog(page).getByLabel("Blank 2").fill("12");
  await expect(dialog(page)).toContainText("Hi Sara, order 12 is ready");
  await submit(page, { "Phone number with the country code": "+20 105 550 0088", Name: "Sara" });
  await toast(page, "Sent");
  expect(asked).toMatchObject({ to: "+20 105 550 0088", contact_name: "Sara", template: "ready", language: "en", values: ["Sara", "12"] });
});

test("a conversation is given to somebody, who finds it", async ({ open }) => {
  const page = await open("talk");
  await go(page, "/inbox");
  await list(page).click();
  const show = page.getByRole("button", { name: "Show details & AI insights" });
  if (await show.first().isVisible()) await show.first().click();
  await expect(page.getByText("Not in your customers yet.").first()).toBeVisible();
  await page.getByLabel("Taken care of by").filter({ visible: true }).first().selectOption({ label: "Member talk" });
  const staff = await open("talk-staff");
  await expect(async () => {
    const { conversations } = await api(page, "GET", "/api/inbox/conversations?assignee=none");
    expect(conversations.some((c) => c.contact_name === "Mona Adel")).toBe(false);
  }).toPass();
  await go(staff, "/inbox");
  await button(staff, "Filter conversations").click();
  await button(staff, "Me").click();
  await expect(staff.getByText("Mona Adel").first()).toBeVisible();
  await expect(staff.getByText("Writer Wael")).toHaveCount(0);
  await expect(button(staff, "Tools of the inbox")).toHaveCount(0);
});

test("the same on a small phone in Arabic", async ({ open }) => {
  const page = await open("talk", { ...PHONE, lang: "ar" });
  const fits = async (name) => {
    await page.screenshot({ path: `screens/phone-ar-inbox-${name}.jpg`, type: "jpeg", quality: 60 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBeLessThanOrEqual(1);
  };
  await go(page, "/inbox");
  await expect(list(page)).toBeVisible();
  await fits("list");
  await button(page, "رسالة جديدة").first().click();
  await fits("new");
  await dialog(page).getByRole("button", { name: /رسالة بريد جديدة/ }).click();
  await fits("email");
  await page.keyboard.press("Escape");
  await list(page).click();
  await expect(composer(page)).toBeVisible();
  await fits("thread");
  await button(page, "إظهار التفاصيل ورؤى الذكاء الاصطناعي").click();
  await expect(page.getByLabel("يتابعها").filter({ visible: true }).first()).toBeVisible();
  await fits("person");
});

test("starting over counts first and needs a second press", async ({ open }) => {
  const page = await open("talk");
  await go(page, "/inbox");
  await expect(list(page)).toBeVisible();
  await button(page, "Tools of the inbox").click();
  await button(page, "Repair names and duplicates").click();
  await button(dialog(page), "Look").click();
  await expect(dialog(page)).toContainText("There is nothing to repair.");
  await page.keyboard.press("Escape");
  await button(page, "Tools of the inbox").click();
  await button(page, "Clear the inbox").click();
  await expect(dialog(page)).toContainText("deleted for good after 30 days");
  await expect(list(page)).toBeVisible();
  await dialog(page).getByRole("button", { name: /^Clear \d+ conversations$/ }).click();
  await toast(page, "The inbox is empty now.");
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByText("Mona Adel")).toHaveCount(0);
  whatsapp("talk", "wamid.talk9", "201055500011", "Mona Adel", "A fresh start");
  await expect(page.getByText("A fresh start").first()).toBeVisible({ timeout: 30_000 });
});
