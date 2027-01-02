// For whoever uses the keyboard or has the screen read to them.
import { PHONE, api, button, dialog, expect, go, row, test } from "./kit.mjs";

const PAGES = ["dashboard", "command-center", "calendar", "inbox", "marketing", "strategy", "analytics", "media", "ads-manager", "tiktok-ads-manager", "linkedin-ads-manager", "twitter-ads-manager", "google-ads-manager", "sales", "products", "warehouse", "finance", "support", "call-center", "hr", "time", "legal-advisor", "website", "reputation-intelligence", "google-scoring", "operations-hub", "smart-automations", "ai-agent", "brand-voice", "knowledge-base", "usage", "integrations", "profile", "billing", "settings"];

/** What can be pressed or filled in and has no name for a screen reader. */
const nameless = () =>
  [...document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, [role=tab], [role=switch], [role=checkbox]")].filter((e) => {
    if (!e.getClientRects().length || e.closest("[aria-hidden=true]")) return false;
    const by = (e.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => id && document.getElementById(id)?.textContent).join("");
    const inside = [e, ...e.querySelectorAll("[aria-label], img[alt], svg title")].map((x) => x.getAttribute("aria-label") ?? x.getAttribute("alt") ?? (x.tagName === "title" ? x.textContent : "")).join("");
    const own = [...(e.labels ?? [])].map((l) => l.textContent).join("") + (e.matches("input, select, textarea") ? "" : e.textContent);
    return !`${by}${inside}${own}${e.getAttribute("title") ?? ""}`.trim();
  }).map((e) => e.outerHTML.slice(0, 160));

test("every page has one title, a name in the tab of the browser, and a name on everything that can be pressed", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("sell");
  const titles = new Map();
  const wrong = [];
  for (const path of PAGES) {
    await go(page, `/${path}`);
    await expect(page.locator("h1").first()).toBeAttached();
    await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
    const heads = await page.locator("h1").count();
    if (heads !== 1) wrong.push(`${path}: ${heads} titles`);
    const title = await page.title();
    if (titles.has(title)) wrong.push(`${path}: called "${title}" like ${titles.get(title)}`);
    titles.set(title, path);
    // Only the inside of a page scrolls; something hidden below it must not make the whole window longer.
    const longer = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    if (longer > 1) wrong.push(`${path}: the window scrolls by ${longer}`);
    for (const e of await page.evaluate(nameless)) wrong.push(`${path}: no name on ${e}`);
  }
  expect(wrong).toEqual([]);
});

test("the keyboard reaches the page, its tabs and its windows", async ({ open }) => {
  const page = await open("sell");
  await go(page, "/finance");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to the content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  const tabs = page.getByRole("tablist").first().getByRole("tab");
  await tabs.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(tabs.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");

  await go(page, "/sales#leads");
  const add = button(page, "Add a lead").first();
  await add.click();
  await expect(dialog(page)).toBeVisible();
  const inside = () => page.evaluate(() => document.querySelector("[role=dialog]")?.contains(document.activeElement));
  expect(await inside()).toBe(true);
  for (let i = 0; i < 40; i++) await page.keyboard.press("Tab");
  expect(await inside()).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(add).toBeFocused();
});

test("what went wrong stays on the screen until it is closed, and what worked goes by itself", async ({ open }) => {
  const page = await open("sell");
  page.allowed.add(422);
  await go(page, "/sales#leads");
  await api(page, "POST", "/api/app/sales/run", { action: "create_lead", input: { name: "Karma Access", email: "karma.access@example.com" } });
  await page.reload();
  await row(page, "Karma Access").getByRole("button", { name: /^Karma Access/ }).click();
  const refuse = (route) => (route.request().postData()?.includes("convert_lead") ? route.fulfill({ status: 422, json: { message: "This was refused." } }) : route.fallback());
  await page.route("**/api/app/sales/run", refuse);
  await button(page, "Convert to a deal").click();
  const trouble = page.getByRole("alert").filter({ hasText: "This was refused." });
  await expect(trouble).toBeVisible();
  await page.waitForTimeout(6_000);
  await expect(trouble).toBeVisible();
  await trouble.getByRole("button", { name: "Dismiss" }).click();
  await expect(trouble).toHaveCount(0);
  await page.unroute("**/api/app/sales/run", refuse);
  await button(page, "Convert to a deal").click();
  const done = page.getByRole("status").filter({ hasText: "is now a deal." });
  await expect(done).toBeVisible();
  await expect(done).toHaveCount(0, { timeout: 8_000 });
});

test("on a phone the open tab is in full view, also when a link leads to it", async ({ open }) => {
  const page = await open("boss", PHONE);
  for (const [address, name] of [["/operations-hub#week", "Week"], ["/admin#keys", "License keys"], ["/admin/users", "Users"]]) {
    await go(page, address);
    const tab = page.getByRole("tab", { name, exact: true });
    await expect(tab).toHaveAttribute("aria-selected", "true");
    // The arrows lie over the first and last 28 points of the strip.
    await expect.poll(() => tab.evaluate((el) => {
      const [me, strip] = [el.getBoundingClientRect(), el.parentElement.getBoundingClientRect()];
      const at = document.elementFromPoint(me.left + me.width / 2, me.top + me.height / 2);
      return me.left >= strip.left - 1 && me.right <= strip.right + 1 && el.contains(at);
    }), address).toBe(true);
  }
});
