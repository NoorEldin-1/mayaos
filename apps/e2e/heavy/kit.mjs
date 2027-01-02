// What every heavy test shares: a signed-in page that fails on any error nobody expected, and words for filling forms.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { test as base, expect } from "@playwright/test";

export { expect };
export const BASE = "http://localhost:3000";
const OPTIONS = { baseURL: BASE, viewport: { width: 1440, height: 900 }, timezoneId: "Africa/Cairo", locale: "en-GB", permissions: ["clipboard-read", "clipboard-write"], acceptDownloads: true };
export const PHONE = { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true };

function watch(page, problems) {
  /** Answers the test expects, such as 422 for a form that must be refused. */
  page.allowed = new Set();
  page.on("pageerror", (e) => problems.push(`crash: ${e.message}`));
  // Next says so when a link in view cannot be fetched ahead, then opens it the ordinary way.
  const quiet = /^Failed to (load resource|fetch RSC payload)/;
  page.on("console", (m) => m.type() === "error" && !quiet.test(m.text()) && problems.push(`console: ${m.text().slice(0, 400)}`));
  page.on("response", async (r) => {
    if (!r.url().startsWith(BASE) || r.status() < 400) return;
    const line = `${r.status()} ${r.request().method()} ${r.url().slice(BASE.length)}`;
    if (!page.allowed.has(r.status())) problems.push(line);
    // What was refused and why, for whoever reads a failed run.
    if (r.request().method() !== "GET") console.log(`  ${line}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
  });
}

export const test = base.extend({
  /** open("sell") is the admin of the workspace "sell", open("sell-staff") its ordinary member, open(null) a visitor. */
  open: async ({ browser }, use) => {
    const problems = [];
    const contexts = [];
    const start = async (options, lang) => {
      const context = await browser.newContext({ ...OPTIONS, ...options });
      contexts.push(context);
      // The published sites of clients have no storage at all.
      await context.addInitScript((l) => { try { if (location.protocol === "http:") localStorage.setItem("kha.lang", l); } catch { /* nothing to remember there */ } }, lang);
      return context;
    };
    await use(async (who, { lang = "en", ip, ...options } = {}) => {
      const file = `.auth/${who}.json`;
      if (who && !existsSync(file)) {
        mkdirSync(".auth", { recursive: true });
        const context = await start({}, lang);
        const page = await context.newPage();
        await page.goto("/login");
        await page.fill('input[name="email"]', `${who}@example.com`);
        await page.fill('input[name="password"]', "correct-horse");
        await page.click('button[type="submit"]');
        await page.waitForURL("**/dashboard");
        await context.storageState({ path: file });
        await context.close();
      }
      const context = await start({ ...options, ...(who ? { storageState: file } : {}) }, lang);
      // A visitor from an address of their own does not share the limits of the others.
      if (ip) await context.route(`${BASE}/**`, (route) => route.continue({ headers: { ...route.request().headers(), "x-forwarded-for": ip } }));
      const page = await context.newPage();
      teach(page);
      watch(page, problems);
      return page;
    });
    for (const context of contexts) await context.close().catch(() => undefined);
    expect(problems, "errors nobody expected").toEqual([]);
  },
});

/** Our own lists answer to the same call as those of the browser: selectOption("value"), ({ label }) or ({ index }). */
function teach(page) {
  const locator = Object.getPrototypeOf(page.locator("body"));
  if (locator.taught) return;
  locator.taught = true;
  const native = locator.selectOption;
  locator.selectOption = async function (want, options) {
    if (await this.evaluate((e) => e.tagName === "SELECT", undefined, options)) return native.call(this, want, options);
    const pick = typeof want === "string" ? { value: want } : want;
    await this.click(options);
    const all = (await choices(this)).getByRole("option");
    await (pick.index !== undefined ? all.nth(pick.index) : pick.label !== undefined ? all.and(this.page().getByRole("option", { name: pick.label, exact: true })).first() : all.and(this.page().locator(`[data-value="${String(pick.value).replace(/["\\]/g, "\\$&")}"]`))).click(options);
  };
}
/** What an open list offers. */
export const choices = async (list) => list.page().locator(`[id="${await list.and(list.page().getByRole("combobox")).getAttribute("aria-controls")}"]`);
/** How many choices a list has: looks, and closes it again. */
export async function offers(list, count) {
  await list.click();
  await expect((await choices(list)).getByRole("option")).toHaveCount(count);
  // An open list answers to the name of its button too.
  const button = list.and(list.page().getByRole("combobox"));
  await button.press("Escape");
  await expect(button).toHaveAttribute("aria-expanded", "false");
}
/** The value behind a list or a date, whatever words it shows. */
export const holds = (input, value) => expect(input).toHaveAttribute("data-value", value);

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const field = (scope, label) => scope.getByLabel(new RegExp(`^${escape(label)}( \\*)?$`));
export const button = (scope, name) => scope.getByRole("button", { name, exact: true });
/** The window that is open: a form, or a question before something is deleted. */
export const dialog = (page) => page.getByRole("dialog").or(page.locator('[role="alertdialog"][aria-modal="true"]').filter({ visible: true }));
export const row = (page, text) => page.locator("tbody tr, main li").filter({ hasText: text }).filter({ visible: true });
/** A card with a title: numbers at the top, or a box of the page. */
export const panel = (page, title) => page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
export const kpi = (page, label) => page.locator("div.rounded-2xl, a.rounded-2xl").filter({ has: page.getByText(label, { exact: true }) }).filter({ has: page.locator(".font-display") });
export const toast = (page, text) => expect(page.getByRole("status").or(page.getByRole("alert")).filter({ hasText: text }).first()).toBeVisible();

/** Fills fields by the words beside them, whatever kind they are. */
export async function fill(scope, values) {
  for (const [label, value] of Object.entries(values)) {
    const input = field(scope, label).first();
    await input.waitFor();
    const kind = await input.evaluate((e) => e.getAttribute("role") ?? (e.tagName === "INPUT" ? e.type : e.tagName));
    if (kind === "SELECT" || (kind === "combobox" && (await input.evaluate((e) => e.tagName === "BUTTON")))) await input.selectOption(value === "" ? "" : { label: value });
    else if (["checkbox", "radio", "switch"].includes(kind)) await input.setChecked(value);
    else await input.fill(String(value));
  }
}

/** Fills the open window and saves it. With `error`, it must stay open and say why. */
export async function submit(page, values = {}, { error } = {}) {
  const d = dialog(page);
  await fill(d, values);
  await d.locator('button[type="submit"]').click();
  if (error) await expect(d).toContainText(error);
  else await expect(d).toBeHidden();
}

/** The question that is asked before something that matters. */
export const question = (page) => page.locator('[role="alertdialog"][aria-modal="true"]').filter({ has: page.locator("#ask-text") });
/** Presses the button that says what will happen, and the question goes. */
export async function sure(page, action) {
  await button(question(page), action).click();
  await expect(question(page)).toHaveCount(0);
}

/** Presses delete on a row, first changes their mind, then means it. */
export async function remove(page, label) {
  await button(page, label).click();
  await expect(dialog(page)).toContainText("cannot be undone");
  await button(dialog(page), "Cancel").click();
  await expect(dialog(page)).toBeHidden();
  await button(page, label).click();
  await button(dialog(page), "Delete").click();
  await expect(dialog(page)).toBeHidden();
}

/** An empty field that must be filled is refused, and the screen says so in our words. */
export async function needs(page, label) {
  await dialog(page).locator('button[type="submit"]').click();
  // A list or a tick box keeps what the form reads inside of it.
  await expect.poll(() => field(dialog(page), label).first().evaluate((e) => (e.matches("button") ? e.querySelector("input") : e).validity.valid)).toBe(false);
  // Most forms say it in a note of ours, a few beside the field.
  await expect(page.locator('[role="alert"][popover]').or(dialog(page).getByText(/ is required\.$/)).first()).toBeVisible();
  await expect(dialog(page)).toBeVisible();
}

/** Opens the menu of a row and picks from it. */
export async function choose(page, name, item) {
  await button(page, `Actions for ${name}`).first().click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

export async function go(page, path) {
  // A change of the #part alone would not load the page again.
  await page.goto("about:blank");
  await page.goto(path);
}

export async function search(page, text) {
  await page.getByRole("searchbox", { name: "Search", exact: true }).first().fill(text);
}

/** Saves the CSV of a list and returns its text. */
export async function csv(page) {
  const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Export as CSV").click()]);
  const chunks = [];
  for await (const c of await file.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

export const csvFile = (text, name = "file.csv") => ({ name, mimeType: "text/csv", buffer: Buffer.isBuffer(text) ? text : Buffer.from(text) });

/** The day in Cairo, as a date field takes it. */
export const day = (add = 0) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(Date.now() + add * 86_400_000));
export const shownDay = (add = 0) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day(add)}T00:00:00Z`));

/** Runs a script inside the API container: for what the clock, or a network such as WhatsApp, would start. */
export const inside = (code) => execFileSync("docker", ["compose", "-f", "compose.yml", "exec", "-T", "api", "node", "-e", code], { encoding: "utf8", timeout: 60_000 });
export const job = (name, data = {}) => inside(`const {Queue}=require('bullmq');const IORedis=require('ioredis');const q=new Queue(require('/app/apps/api/dist/posts/publish.queue').QUEUE,{connection:new IORedis(process.env.REDIS_URL,{maxRetriesPerRequest:null})});q.add(${JSON.stringify(name)},${JSON.stringify(data)}).then(()=>process.exit(0))`);

/** Runs an action of the orders as the person signed in on this page. */
export const depot = (page, action, input = {}) => api(page, "POST", "/api/app/warehouse/run", { action, input });
export const act = (page, action, input = {}) => api(page, "POST", "/api/app/orders/run", { action, input });
/** Takes an order of goods through its stages until it stands at that one. */
export async function walk(page, id, to) {
  const stages = { new: "picking", picking: "picking", packing: "packing", packed: "shipping", shipped: "delivery" };
  for (let { order } = await act(page, "order.get", { id }); order.status !== to; ) {
    const stage = stages[order.status];
    if (!order.assignments.some((a) => a.stage === stage)) ({ order } = await act(page, "procedure.claim", { id, stage }));
    if (order.status !== to) ({ order } = await act(page, "order.advance", { id }));
  }
}
/** The number of the nth order of this year. */
export const so = (n) => `SO-${day().slice(0, 4)}-${String(n).padStart(5, "0")}`;
/** Finds something in the catalog and puts it on the open order. */
export async function put(d, name, words = "Add an item to this order") {
  await d.getByRole("searchbox", { name: words }).fill(name);
  await d.getByRole("button", { name: new RegExp(`^${escape(name)}`) }).first().click();
}

/** Calls the API as the person signed in on this page: to prepare data that another test already enters by hand. */
export const api = (page, method, path, body) =>
  page.evaluate(async ([m, p, b]) => {
    const token = decodeURIComponent(/(?:^|; )XSRF-TOKEN=([^;]*)/.exec(document.cookie)?.[1] ?? "");
    const r = await fetch(p, { method: m, headers: { "Content-Type": "application/json", Accept: "application/json", "X-XSRF-TOKEN": token }, body: b && JSON.stringify(b) });
    const json = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${r.status} ${m} ${p}: ${JSON.stringify(json)}`);
    return json;
  }, [method, path, body]);
