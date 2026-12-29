// The AI in the inbox: the agent, a suggested reply, the reading of a conversation, and WhatsApp templates.
import { api, button, dialog, expect, field, fill, go, test } from "./kit.mjs";

const start = async (page) => {
  await go(page, "/inbox");
  await page.getByText("Mona Adel").first().click();
  await expect(page.getByText("The delivery was late again, please help").first()).toBeVisible();
};
const reply = (page) => page.locator("textarea").filter({ visible: true }).last();

test("suggested reply and insights come only when asked, and nothing is sent", async ({ open }) => {
  const page = await open("chat");
  await start(page);
  await button(page, "AI suggested reply").click();
  await expect(reply(page)).toHaveValue("Hello Mona Adel, sorry about that. We are checking it now.");
  if (!(await button(page, "Read the conversation").isVisible())) await page.getByRole("button", { name: /insights/i }).first().click();
  await button(page, "Read the conversation").click();
  await expect(page.getByText("Negative", { exact: true })).toBeVisible();
  await expect(page.getByText("Call the driver")).toBeVisible();
  await page.reload();
  const { messages } = await api(page, "GET", `/api/inbox/conversations/${(await api(page, "GET", "/api/inbox/conversations")).conversations[0].id}/messages`);
  expect(messages).toHaveLength(1);
});

test("the agent: switch it on, try it, stop it in one conversation", async ({ open }) => {
  const page = await open("chat");
  await go(page, "/support#articles");
  await api(page, "POST", "/api/records/articles", { title: "Opening hours", body: "We open at nine.", published: true });
  await start(page);
  await button(page, "AI Agent: off").click();
  const d = dialog(page);
  await fill(d, { "What it does": "Answers customers by itself" });
  await fill(d, { "Replies per conversation in a day": 3, "Message when a person must take over": "A colleague will write to you." });
  const seen = [];
  page.on("request", (r) => r.method() !== "GET" && seen.push(`${r.method()} ${r.url()} ${r.postData()}`));
  page.on("requestfailed", (r) => seen.push(`failed ${r.url()}`));
  await page.evaluate(() => document.addEventListener("submit", (e) => console.log("submit", e.target.outerHTML.slice(0, 80)), true));
  page.on("console", (m) => seen.push(m.text()));
  await page.evaluate(() => {
    new MutationObserver((list) => list.forEach((x) => x.addedNodes.forEach((n) => console.log("added", n.textContent.slice(0, 200))))).observe(document.body, { childList: true, subtree: true });
    const { stringify } = JSON;
    JSON.stringify = (...a) => { try { return stringify(...a); } catch (e) { console.log("stringify", e.stack); throw e; } };
    const { open } = XMLHttpRequest.prototype;
    XMLHttpRequest.prototype.open = function (...a) { console.log("xhr", a.join(" ")); return open.apply(this, a); };
  });
  await d.locator('button[type="submit"]').first().click();
  await page.waitForTimeout(1500);
  seen.push(await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] form')].map((f) => `${f.checkValidity()} ${[...f.elements].filter((e) => !e.validity.valid).map((e) => e.outerHTML).join()}`).join(" | ")), await page.locator("body").innerText().then((t) => t.slice(-400)));
  expect(seen.join("\n")).toContain("PUT");
  await field(d, "Question of a customer").fill("What are your opening hours?");
  await button(d, "Ask").click();
  await expect(d.getByRole("status")).toContainText("We open at nine.");
  await field(d, "Question of a customer").fill("Give me my money back");
  await button(d, "Ask").click();
  await expect(d.getByRole("status")).toContainText("Would call a person");
  await page.keyboard.press("Escape");
  await expect(button(page, "AI Agent: on")).toBeVisible();
  await button(page, "Stop it here").click();
  await expect(page.getByText("The agent is stopped in this conversation.")).toBeVisible();
  await button(page, "Let it answer").click();
  await expect(button(page, "Stop it here")).toBeVisible();
});

test("a WhatsApp template: choose, fill the blanks, send", async ({ open }) => {
  const page = await open("chat");
  await page.route("**/api/inbox/whatsapp/templates?**", (r) => r.fulfill({ json: { templates: [{ name: "order_ready", language: "en", status: "APPROVED", sendable: true, body: "Hi {{1}}, order {{2}} is ready", variables: 2 }, { name: "later", language: "en", status: "PENDING", sendable: true, body: "x", variables: 0 }] } }));
  let asked;
  await page.route("**/api/inbox/conversations/*/template", (r) => { asked = r.request().postDataJSON(); return r.fulfill({ status: 201, json: { message: { id: "t1", direction: "out", type: "template", body: "Hi Mona Adel, order 12 is ready", status: "sent", created_at: new Date().toISOString(), sent_at: new Date().toISOString(), attachments: null } } }); });
  await start(page);
  await button(page, "Templates").click();
  await expect(dialog(page)).toContainText("1 more");
  await dialog(page).getByRole("button", { name: /order_ready/ }).click();
  await expect(field(dialog(page), "Blank 1")).toHaveValue("Mona Adel");
  await field(dialog(page), "Blank 2").fill("12");
  await expect(dialog(page)).toContainText("Hi Mona Adel, order 12 is ready");
  await button(dialog(page), "Send").click();
  await expect(dialog(page)).toBeHidden();
  expect(asked).toEqual({ name: "order_ready", language: "en", values: ["Mona Adel", "12"] });
});
