// Automations that are drawn: by hand, by pulling lines, from a list on a phone, by the AI and from outside. And the simple rules.
import { api, button, choices, dialog, expect, field, fill, go, job, kpi, PHONE, remove, row, submit, sure, test, toast } from "./kit.mjs";

const node = (page, id) => page.locator(`.react-flow__node[data-id="${id}"]`);
const side = (page) => page.getByRole("complementary", { name: "The chosen step" });
const add = (page, kind) => page.getByRole("combobox", { name: "Add a step", exact: true }).selectOption({ label: kind });
const lines = (page) => page.locator(".react-flow__edge");
/** What the last run came to; it can be repeated once it has ended. */
const outcome = (page) => page.getByRole("status").filter({ hasText: "Repeat this run" });
const save = async (page) => { await button(page, "Save").click(); await toast(page, "Saved."); };
const task = (scope, title) => fill(scope, { Section: "Time", Action: "Create a task", Task: title });

async function draw(page, name) {
  await go(page, "/smart-automations");
  await button(page, "New flow").click();
  await expect(page.locator("[data-flow-board]")).toBeVisible();
  await field(page, "Name of the flow").fill(name);
}
/** Runs happen in the background service. */
const later = (page, path, check) => expect(async () => { await go(page, path); await check(); }).toPass({ timeout: 45_000 });

test("two branches with conditions: tried first, then done for real", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "Sort the orders");
  await expect(button(page, "Try it")).toBeDisabled();
  await add(page, "Branches");
  await expect(lines(page)).toHaveCount(1);
  await fill(side(page), { "Branch 1": "Large", "Branch 2": "Small" });
  await add(page, "Action");
  await task(side(page), "Large order");
  await side(page).getByText("Condition", { exact: true }).click();
  await button(side(page), "Add a check").click();
  await fill(side(page), { "What to look at": "amount", Comparison: "is at least", Value: "1000" });
  await node(page, "n1").click();
  await add(page, "Action");
  await task(side(page), "Small order");
  await expect(lines(page)).toHaveCount(3);
  await button(page, "Show all").click();
  await page.screenshot({ path: "screens/flow-drawing.png" });

  await button(page, "Try it").click();
  await expect(outcome(page)).toContainText("Tried only");
  await expect(node(page, "n2")).toContainText("Not reached");
  await expect(node(page, "n3")).toContainText("Tried only");
  await field(page, "Test mode").uncheck();
  await button(page, "Run once").click();
  await sure(page, "Run once");
  await expect(outcome(page)).toContainText("Done");
  await expect(node(page, "n3")).toContainText("Done");
  await node(page, "n3").click();
  await expect(side(page).getByRole("region", { name: "Last run of this step" })).toContainText("Small order");
  await page.screenshot({ path: "screens/flow-ran.png" });

  await field(page, "Name of the flow").fill("Another name");
  await button(page, "Back").click();
  await expect(dialog(page)).toContainText("Leave without saving?");
  await button(dialog(page), "Leave").click();
  await expect(row(page, "Sort the orders")).toContainText("Flow");
  await expect(row(page, "Sort the orders")).toContainText("Off");
  await go(page, "/time#tasks");
  await expect(row(page, "Small order")).toHaveCount(1);
  await expect(row(page, "Large order")).toHaveCount(0);

  // It opens again as it was left.
  await go(page, "/smart-automations");
  await button(page, "Edit: Sort the orders").click();
  await expect(lines(page)).toHaveCount(3);
  await node(page, "n2").click();
  await expect(field(side(page), "Task")).toHaveValue("Large order");
  await expect(field(side(page), "Value")).toHaveValue("1000");
  await button(page, "Back").click();
  await remove(page, "Delete: Sort the orders");
});

test("lines are pulled from one step to another, never in a circle", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "Lines");
  await add(page, "Action");
  await task(side(page), "First");
  await add(page, "Action");
  await task(side(page), "Second");
  await button(side(page), "Remove line from Create a task (n1)").click();
  await expect(lines(page)).toHaveCount(1);
  await expect(side(page)).toContainText("Nothing leads here yet");
  await button(page, "Show all").click();
  await page.waitForTimeout(500);
  const pull = async (from, to) => {
    const middle = async (id, where) => { const b = await node(page, id).locator(`.react-flow__handle-${where}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    await page.mouse.move(...(await middle(from, "right")));
    await page.mouse.down();
    await page.mouse.move(...(await middle(to, "left")), { steps: 12 });
    await page.mouse.up();
  };
  await pull("n1", "n2");
  await expect(lines(page)).toHaveCount(2);
  await expect(side(page)).not.toContainText("Nothing leads here yet");
  await pull("n2", "n1");
  await expect(lines(page)).toHaveCount(2);
  await button(side(page), "Delete this step").click();
  await expect(node(page, "n2")).toHaveCount(0);
  await expect(lines(page)).toHaveCount(1);
  await button(page, "Back").click();
  await button(dialog(page), "Leave").click();
});

test("a loop, made in the list instead of the drawing", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "Each name");
  await button(page, "List").click();
  const step = (n) => page.locator("ol > li").nth(n);
  await add(page, "Prepare values");
  await button(page, "Add a value").click();
  await fill(page, { "Name of value 1": "names", "Value 1": "{{ split('Ali,Mona', ',') }}" });
  await add(page, "For each");
  await field(page, "The list").fill("{{nodes.n1.names}}");
  await add(page, "Action");
  await task(step(3), "Greet {{item}}");
  await add(page, "Gather");
  await fill(page, { "Make of them": "One text", "Field of each result": "title" });
  await add(page, "Action");
  await task(step(5), "All: {{nodes.n4.value}}");
  await field(page, "Test mode").uncheck();
  await button(page, "Run once").click();
  await sure(page, "Run once");
  await expect(outcome(page)).toContainText("Done");
  await go(page, "/time#tasks");
  for (const title of ["Greet Ali", "Greet Mona", "All: Greet Ali, Greet Mona"]) await expect(row(page, title).first()).toBeVisible();
});

test("the AI draws it, and it starts when a task is added", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "Tell me about tasks");
  await field(page, "Describe the flow").fill("When a task is added, tell the managers");
  await button(page, "Draw it").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(node(page, "tell")).toContainText("Notify the managers");
  await node(page, "trigger").click();
  await fill(side(page), { Starts: "When something happens", "What happens": "Task created" });
  await node(page, "tell").click();
  const from = side(page).getByRole("combobox", { name: "Take from a step: Text" });
  await from.click();
  await expect(await choices(from)).toContainText("Start → task_title");
  await page.keyboard.press("Escape");
  await add(page, "Action");
  await fill(side(page), { Section: "Time", Action: "Create a task" });
  await field(side(page), "Describe this step").fill("the late parcel");
  await button(side(page), "Fill in").click();
  await expect(field(side(page), "Task")).toHaveValue("Call about: the late parcel");
  await field(page, "Test mode").uncheck();
  await save(page);
  await button(page, "Back").click();
  await button(row(page, "Tell me about tasks"), "Turn on").click();
  await expect(row(page, "Tell me about tasks")).toContainText("On");
  await api(page, "POST", "/api/app/operations-hub/run", { action: "create_task", input: { task_title: "Count the cups" } });
  const run = page.locator("details").filter({ hasText: "Tell me about tasks" });
  await later(page, "/smart-automations#runs", () => expect(run.first()).toContainText("Done", { timeout: 1500 }));
  await expect(run.first()).toContainText("By an event");
  // The task that it makes itself starts nothing.
  await expect(run).toHaveCount(1);
  await go(page, "/time#tasks");
  await expect(row(page, "Call about: the late parcel")).toHaveCount(1);
  await go(page, "/smart-automations");
  await button(row(page, "Tell me about tasks"), "Turn off").click();
  await sure(page, "Turn off");
  await expect(row(page, "Tell me about tasks")).toContainText("Off");
});

test("another system starts it through its own address", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "From the shop");
  await add(page, "Action");
  await task(side(page), "{{trigger.msg}}");
  await node(page, "trigger").click();
  await fill(side(page), { Starts: "When another system calls" });
  await expect(side(page)).toContainText("Save the flow to get this.");
  await field(page, "Test mode").uncheck();
  await save(page);
  await expect(field(side(page), "Address to call")).toHaveValue(/\/api\/webhooks\/automation\/whk_/);
  const { pathname } = new URL(await field(side(page), "Address to call").inputValue());
  expect((await page.request.post(pathname, { data: { msg: "x" } })).status()).toBe(409);
  await button(page, "Back").click();
  await button(row(page, "From the shop"), "Turn on").click();
  await expect(row(page, "From the shop")).toContainText("On");
  expect((await page.request.post(pathname, { data: { msg: "Parcel 77 left" } })).status()).toBe(200);
  await later(page, "/time#tasks", () => expect(row(page, "Parcel 77 left")).toHaveCount(1, { timeout: 1500 }));
});

test("a list from before opens as a drawing and stays a list until it is saved", async ({ open }) => {
  const page = await open("flows");
  await go(page, "/smart-automations");
  await api(page, "POST", "/api/automations", { name: "Old list", trigger: "manual", config: {}, steps: [{ type: "only_if", condition: { field: "amount", op: "more", value: "5" } }, { type: "notify", text: "Hi" }], active: false });
  await go(page, "/smart-automations");
  await button(page, "Open as a drawing: Old list").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await button(page, "Back").click();
  await expect(button(page, "Open as a drawing: Old list")).toBeVisible();
  await button(page, "Open as a drawing: Old list").click();
  await save(page);
  await button(page, "Back").click();
  await expect(row(page, "Old list")).toContainText("Flow");
  await expect(button(page, "Open as a drawing: Old list")).toHaveCount(0);
});

test("simple rules: the usual five, a new one, a trial and one that works by itself", async ({ open }) => {
  const page = await open("flows");
  await go(page, "/smart-automations#rules");
  await button(page, "Add the usual rules").click();
  await toast(page, "Five rules were added.");
  await expect(kpi(page, "Rules")).toContainText("5");
  await expect(row(page, "Negative review alert")).toContainText("Test mode");
  await button(page, "New rule").click();
  await submit(page, { Name: "Refunds", When: "Only when I press Run", "Only if": "The message has this word", "Word or number": "refund", "Do this": "Create a task", Title: "Look at the refund" });
  await expect(row(page, "Refunds")).toContainText("The message has this word refund");
  await button(page, "Try: Refunds").click();
  await fill(dialog(page), { "What they wrote": "A refund please" });
  await button(dialog(page), "Show what happens").click();
  await expect(dialog(page)).toContainText("It would start.");
  await fill(dialog(page), { "What they wrote": "Hello" });
  await button(dialog(page), "Show what happens").click();
  await expect(dialog(page)).toContainText("It would not start: the message does not have “refund”");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await remove(page, "Delete: Refunds");

  await button(page, "Edit: Daily team briefing").click();
  await submit(page, { "Test mode: write down what it would do, and do nothing": false });
  await button(row(page, "Daily team briefing"), "Turn on").click();
  await expect(kpi(page, "Turned on")).toContainText("1");
  job("automation-rules");
  await later(page, "/smart-automations#rules", () => expect(page.getByText("the admins were told").first()).toBeVisible({ timeout: 1500 }));
  await expect(row(page, "Daily team briefing").first()).toContainText("1 of 1 arrived");
  await page.screenshot({ path: "screens/rules.png", fullPage: true });
});

test("apps are connected with a key that is never shown again", async ({ open }) => {
  const page = await open("flows");
  const app = (name) => page.locator("main li").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await go(page, "/integrations#apps");
  // Every kind of app has its place, and what only the platform can switch on says so.
  for (const name of ["Email and meetings", "Messages to customers", "Customers and sales", "Team chat"]) await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(app("Zoho CRM")).toContainText("Setup needed");
  await expect(app("Zoho CRM").getByRole("button")).toHaveCount(0);
  await button(page, "Connect Slack").click();
  page.allowed.add(422);
  await submit(page, { "Webhook address": "http://hooks.slack.com/services/T/B/secret1" }, { error: "The address has to start with https://." });
  await submit(page, { "Webhook address": "https://hooks.slack.com/services/T/B/secret1" });
  await expect(app("Slack")).toContainText("Connected");
  await button(page, "Connect Stripe").click();
  await submit(page, { "Secret key (a restricted key is best)": "rk_test_secret2" });
  await expect(app("Stripe")).toContainText("Connected");
  await page.screenshot({ path: "screens/connectors.png", fullPage: true });
  await go(page, "/integrations#apps");
  await expect(app("Slack")).toContainText("Connected");
  expect(JSON.stringify(await api(page, "GET", "/api/connectors"))).not.toMatch(/secret[12]/);
  await button(page, "Test Slack").click();
  await expect(page.getByRole("status").filter({ hasText: "Slack has no way to check this" })).toBeVisible();
  await button(page, "Switch off Slack").click();
  await sure(page, "Switch off");
  await expect(app("Slack")).toContainText("Off");
  await button(page, "Switch on Slack").click();
  await expect(app("Slack")).toContainText("Connected");
  await button(page, "Disconnect Stripe").click();
  await button(dialog(page), "Disconnect").click();
  await expect(button(page, "Connect Stripe")).toBeVisible();
  // The key goes in as a secret, and what is not one can be read while it is typed.
  await button(page, "Connect Twilio SMS").click();
  await expect(dialog(page).getByLabel("Account SID")).toHaveAttribute("type", "text");
  await expect(dialog(page).getByLabel("Auth token")).toHaveAttribute("type", "password");
  await page.keyboard.press("Escape");
  // They are not channels to publish on.
  await page.getByRole("button", { name: /^Connected/ }).or(page.getByRole("tab", { name: /^Connected/ })).first().click();
  await expect(page.locator("main")).not.toContainText("Slack");
});

test("a request of a flow never reaches our own network, and the step says so", async ({ open }) => {
  const page = await open("flows");
  await draw(page, "Ask another system");
  await add(page, "Action");
  await fill(side(page), { Section: "Connected apps", Action: "HTTP request (call an API / webhook)", "Address (link)": "http://127.0.0.1:3000/api/health" });
  await field(page, "Test mode").uncheck();
  await button(page, "Run once").click();
  await sure(page, "Run once");
  await expect(outcome(page)).toContainText("Failed");
  await node(page, "n1").click();
  await expect(side(page).getByRole("region", { name: "Last run of this step" })).toContainText("not allowed");
  await button(page, "Back").click();
  await remove(page, "Delete: Ask another system");
});

test("a member sees them and changes nothing", async ({ open }) => {
  const page = await open("flows-staff");
  await go(page, "/smart-automations");
  await expect(row(page, "From the shop")).toBeVisible();
  for (const name of ["New flow", "Edit: From the shop", "Delete: From the shop"]) await expect(button(page, name)).toHaveCount(0);
  await go(page, "/smart-automations#rules");
  await expect(row(page, "Negative review alert")).toBeVisible();
  for (const name of ["New rule", "Turn on", "Turn off"]) await expect(button(page, name)).toHaveCount(0);
});

test("on a phone in Arabic it is built from a list", async ({ open }) => {
  const page = await open("flows", { ...PHONE, lang: "ar" });
  const fits = async (name) => {
    await page.screenshot({ path: `screens/flow-phone-${name}.png`, fullPage: true });
    expect(await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth))), name).toBeLessThanOrEqual(1);
  };
  await go(page, "/smart-automations");
  await button(page, "مسار جديد").click();
  await field(page, "اسم المسار").fill("من الهاتف");
  await expect(page.locator("[data-flow-board]")).toHaveCount(0);
  await page.getByRole("combobox", { name: "إضافة خطوة", exact: true }).selectOption({ label: "إجراء" });
  await fill(page, { "القسم": "الوقت", "الإجراء": "إنشاء مهمة", "المهمة": "اتصل بالعميل" });
  await fits("list");
  await page.getByRole("combobox", { name: "إضافة خطوة", exact: true }).selectOption({ label: "فقط إذا" });
  await button(page, "إضافة شرط").first().click();
  await fits("check");
  await button(page, "حذف هذه الخطوة").click();
  await button(page, "جرّبه").click();
  await expect(page.getByRole("status").filter({ hasText: "إعادة هذا التشغيل" })).toContainText("تجربة فقط");
  await button(page, "رسم").click();
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await fits("drawing");
  await go(page, "/smart-automations#rules");
  await expect(row(page, "Negative review alert")).toBeVisible();
  await fits("rules");
  await go(page, "/integrations#apps");
  await expect(page.getByRole("heading", { name: "Slack", exact: true })).toBeVisible();
  await fits("apps");
  await page.getByRole("tab").nth(1).click();
  await fits("networks");
  await page.getByRole("tab").first().click();
  await fits("connected");
});
