// Every section that draws its work: with data, with nothing, for an ordinary member, and with a great deal of it.
import { button, expect, go, PHONE, test } from "./kit.mjs";

const SCENES = ["/dashboard", "/command-center", "/sales", "/marketing#overview", "/strategy", "/analytics", "/support", "/call-center", "/finance", "/products", "/products#orders", "/warehouse", "/hr", "/time", "/time#tasks", "/legal-advisor", "/website", "/reputation-intelligence", "/google-scoring", "/operations-hub", "/operations-hub#approvals", "/knowledge-base", "/usage", "/integrations", "/smart-automations"];
const scene = (page) => page.getByRole("region", { name: /^Scene: / });
const wide = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** What must be drawn in the workspace that has something of everything. */
const DRAWN = ["/dashboard", "/command-center", "/sales", "/marketing#overview", "/analytics", "/support", "/call-center", "/finance", "/products#orders", "/warehouse", "/hr", "/time", "/legal-advisor", "/website", "/reputation-intelligence", "/operations-hub#approvals", "/knowledge-base", "/integrations", "/smart-automations"];

test("with data: a thing is picked by the keyboard, the panel tells of it, and the list stands in", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("owner");
  for (const path of SCENES) {
    await test.step(path, async () => {
      await go(page, path);
      if (DRAWN.includes(path)) await expect(scene(page).first(), path).toBeVisible();
      else if (!(await scene(page).first().waitFor({ timeout: 3000 }).then(() => true, () => false))) return;
      // Branches change what is drawn; the others are picked.
      const picks = scene(page).first().locator("button[aria-pressed]:not([data-branch]):visible:enabled");
      if ((await picks.count()) > 1) {
        const name = await picks.nth(1).getAttribute("aria-label");
        await picks.nth(1).focus();
        await page.keyboard.press("Enter");
        await expect(name ? scene(page).first().getByRole("button", { name, exact: true }).first() : picks.nth(1), path).toHaveAttribute("aria-pressed", "true");
        await expect(page.getByTestId("scene-panel").first(), path).not.toBeEmpty();
      }
      const list = button(page, "List");
      if (await list.count()) {
        await list.first().click();
        // The connected accounts stand on cards.
        await expect(path === "/integrations" ? page.locator("main").getByText("Test Page").first() : page.locator("main table, main ul").first(), path).toBeVisible();
        await button(page, "Scene").first().click();
      }
      expect(await wide(page), path).toBeLessThanOrEqual(0);
    });
  }
});

test("with nothing in it, every section still says what it is for", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("bare");
  for (const path of SCENES) {
    await go(page, path);
    await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
    await expect(async () => expect((await page.locator("main").innerText()).trim().length, path).toBeGreaterThan(60)).toPass({ timeout: 10_000 });
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
});

test("an ordinary member meets no closed door and no empty page", async ({ open }) => {
  test.setTimeout(240_000);
  const page = await open("bare-staff");
  for (const path of SCENES) {
    await go(page, path);
    await expect(async () => expect((await page.locator("main").innerText()).trim().length, path).toBeGreaterThan(40)).toPass({ timeout: 10_000 });
  }
});

test("five hundred deals and three hundred tickets: drawn soon, and never as a crowd", async ({ open }) => {
  const page = await open("bulk");
  await go(page, "/dashboard");
  const branch = scene(page).getByRole("button", { name: /^Sales/ });
  await branch.click();
  await expect(scene(page).getByRole("button", { name: /^Bulk deal/ }).first()).toBeVisible();
  expect(await scene(page).getByRole("button", { name: /^Bulk deal/ }).count()).toBeLessThanOrEqual(8);
  for (const path of ["/sales", "/support"]) {
    await go(page, path);
    const began = Date.now();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(scene(page)).toBeVisible();
    await expect(scene(page).getByText(/Bulk (deal|ticket)/).first()).toBeVisible();
    expect(Date.now() - began, path).toBeLessThan(3000);
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
  // A stage draws some of its deals, and more when asked.
  await go(page, "/sales");
  const stage = page.locator('section[aria-label="Qualified"]');
  await expect(stage.locator("li")).toHaveCount(20);
  await button(stage, "Show more (105)").click();
  await expect(stage.locator("li")).toHaveCount(70);
});

test("long names of ad accounts and long refusals of a platform stay inside a phone", async ({ open }) => {
  const page = await open("owner", PHONE);
  const account = { id: "act_1015431477917254", name: "A very long name of an advertising account", currency: "EGP", connection_name: "The same long name again" };
  const answer = (json, status = 200) => (route) => route.fulfill({ status, json });
  for (const way of ["ads", "google-ads-manager", "linkedin-ads-manager", "tiktok-ads-manager"]) {
    await page.route(`**/api/${way}/status*`, answer({ connected: true, configured: true, ad_accounts: [account], selected_account: account.id, connections: [], scopes: [], missing_scopes: [] }));
  }
  await page.route("**/*ads*/campaigns*", answer({ campaigns: [] }));
  await page.route("**/api/ads/campaigns*", answer([]));
  await page.route("**/api/ads/instagram-accounts*", answer({ accounts: [] }));
  for (const path of ["/ads", "/ads-manager", "/google-ads-manager", "/linkedin-ads-manager", "/tiktok-ads-manager"]) {
    await go(page, path);
    await expect(page.locator("main").getByRole("combobox").filter({ hasText: account.id }).first(), path).toBeVisible();
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
  page.allowed.add(422);
  await page.route("**/api/app/marketing/run", (route) => (route.request().postData().includes("list_feed") ? answer({ message: `Refused: https://example.com/docs/${"permissions-and-features/".repeat(5)}` }, 422)(route) : route.continue()));
  await go(page, "/marketing#timeline");
  await expect(page.getByText("Refused: https://example.com").first()).toBeVisible();
  expect(await wide(page)).toBeLessThanOrEqual(0);
});

/** Runs in the page: how well the words of a button stand out from its own colour, or null when that cannot be told. */
function stands(el) {
  const read = (c) => { const m = c.match(/^rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [r, g, b, a]; };
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const s = getComputedStyle(el);
  const [back, words] = [read(s.backgroundColor), read(s.color)];
  if (!back || !words || back[3] < 1 || s.backgroundImage !== "none" || !el.innerText.trim()) return null;
  const [a, b] = [light(words), light(back)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

for (const theme of ["dark", "light"]) {
  test(`under the mouse the words of a button stay readable, ${theme}`, async ({ open }) => {
    test.setTimeout(240_000);
    const page = await open("owner");
    await page.addInitScript((t) => { try { localStorage.setItem("kha.theme", t); } catch { /* nothing to remember there */ } }, theme);
    const seen = new Set();
    const faint = [];
    for (const path of [...SCENES, "/calendar", "/marketing#compose", "/inbox", "/media", "/ads-manager", "/settings", "/profile", "/billing"]) {
      await go(page, path);
      await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => undefined);
      for (const one of await page.locator("main button:visible:enabled, main a[href]:visible").all()) {
        const look = await one.getAttribute("class", { timeout: 1000 }).catch(() => null);
        // The same look is tried once.
        if (!look || !/\bbg-/.test(look) || seen.has(look)) continue;
        if (!(await one.hover({ timeout: 1500 }).then(() => true, () => false))) continue;
        seen.add(look);
        // The colours change over a moment.
        await page.waitForTimeout(250);
        const ratio = await one.evaluate(stands).catch(() => null);
        if (ratio !== null && ratio < 4.5) faint.push(`${path} ${ratio.toFixed(1)} ${(await one.innerText()).slice(0, 30)}`);
      }
    }
    expect(seen.size).toBeGreaterThan(15);
    expect(faint).toEqual([]);
  });
}
