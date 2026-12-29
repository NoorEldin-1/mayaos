// Opens every screen in English and Arabic, on a desktop and a small phone, and fails on anything broken.
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = "http://localhost:3000";
const PUBLIC = [
  "/", "/pricing", "/agent", "/tools", "/compare", "/enterprise", "/hiring", "/blog", "/news", "/terms-of-service", "/privacy-policy", "/features", "/about", "/contact",
  "/docs", "/status", "/data-deletion-instructions", "/help/smoketest", "/s/smoketest", "/call/smoketest", "/register", "/forgot-password", "/login",
];
const PRIVATE = [
  "/dashboard", "/calendar", "/inbox", "/marketing", "/strategy", "/analytics", "/media", "/ads", "/ads-manager", "/tiktok-ads-manager", "/linkedin-ads-manager",
  "/twitter-ads-manager", "/google-ads-manager", "/integrations", "/profile", "/billing", "/settings", "/settings/team", "/admin", "/admin/users", "/posts/ctestpost1",
  "/operations-hub", "/operations-hub#settings", "/sales", "/sales#contacts", "/sales#forecast", "/hr", "/hr#leaves", "/hr#hiring", "/hr#me", "/finance", "/finance#invoices", "/finance#expenses", "/finance#bank",
  "/products", "/products#stock", "/products#orders", "/time", "/time#tasks", "/time#shifts", "/legal-advisor", "/support", "/support#articles", "/support#help", "/call-center", "/call-center#setup",
  "/website", "/website#pages", "/smart-automations", "/smart-automations#runs", "/reputation-intelligence", "/reputation-intelligence#reviews", "/google-scoring", "/usage", "/ai-agent",
];
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 360, height: 640 } };
const problems = [];

async function visit(page, where, path) {
  const report = (text) => problems.push(`${where} ${path}: ${text}`);
  const onError = (e) => report(`crash: ${e.message.slice(0, 300)}`);
  const onConsole = (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && report(`console: ${m.text().slice(0, 300)}`);
  const onResponse = (r) => r.url().startsWith(BASE) && r.status() >= 400 && report(`${r.status()} ${r.request().method()} ${r.url().slice(BASE.length)}`);
  page.on("pageerror", onError).on("console", onConsole).on("response", onResponse);
  try {
    // A change of the #part alone does not load the page again.
    if (path.includes("#")) await page.goto("about:blank");
    await page.goto(BASE + path, { waitUntil: "load" });
    // Screens that poll never go quiet.
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    const { extra, text, at } = await page.evaluate(() => {
      const root = document.documentElement;
      return { extra: root.scrollWidth - root.clientWidth, text: document.body.innerText.trim().length, at: location.pathname };
    });
    if (at !== path.split("#")[0]) report(`ended at ${at}`);
    if (text < 40) report("the page is empty");
    if (extra > 1) report(`${extra}px wider than the screen`);
    await page.screenshot({ path: `screens/${where}${path.replace(/[/#]/g, "_")}.jpg`, type: "jpeg", quality: 55 });
  } catch (e) {
    report(e.message.slice(0, 300));
  } finally {
    page.off("pageerror", onError).off("console", onConsole).off("response", onResponse);
  }
}

/** Bluesky is the one channel connected with a form of our own. */
async function bluesky(page, where) {
  await page.goto(`${BASE}/integrations`);
  await page.getByRole("tab").nth(1).click();
  await page.getByRole("button", { name: "Bluesky" }).click();
  await page.fill('[role="dialog"] input[name="handle"]', "maya.bsky.social");
  await page.fill('[role="dialog"] input[name="app_password"]', "x");
  // A trial click fails when the button is hidden, covered or disabled.
  await page.locator('[role="dialog"] button[type="submit"]').click({ trial: true, timeout: 5000 });
  await page.screenshot({ path: `screens/${where}_bluesky.jpg`, type: "jpeg", quality: 55 });
}

/** Adds, opens and changes records the way a person does. */
async function business(page, where) {
  const name = `Deal ${where}`;
  await page.goto(`${BASE}/sales`);
  await page.getByRole("button", { name: "Add a deal" }).first().click();
  await page.getByLabel("Deal", { exact: false }).first().fill(name);
  await page.getByLabel("Value").fill("1200");
  await page.locator('[role="dialog"] button[type="submit"]').click();
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByLabel("What happened?").fill("Called them");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Called them").waitFor();
  await page.screenshot({ path: `screens/${where}_deal.jpg`, type: "jpeg", quality: 55 });

  await page.goto(`${BASE}/finance#invoices`);
  await page.getByRole("button", { name: "#1", exact: true }).filter({ visible: true }).click();
  await page.locator("#invoice").waitFor();
  await page.screenshot({ path: `screens/${where}_invoice.jpg`, type: "jpeg", quality: 55 });

  await page.goto(`${BASE}/products#orders`);
  await page.getByRole("button", { name: "New order" }).first().click();
  await page.getByLabel("Quantity").waitFor();
  await page.screenshot({ path: `screens/${where}_order_form.jpg`, type: "jpeg", quality: 55 });
  await page.getByLabel("Quantity").fill("2");
  const picker = page.locator('[role="dialog"] select').last();
  await picker.selectOption({ index: 1 });
  await page.locator('[role="dialog"] button[type="submit"]').click();
  await page.locator('[role="dialog"]').waitFor({ state: "detached" });

  await page.goto(`${BASE}/support`);
  await page.getByRole("button", { name: /Where is my order/ }).filter({ visible: true }).click();
  await page.getByLabel("Write a reply").fill("On its way");
  await page.getByRole("button", { name: "Save as note" }).click();
  await page.getByText("Internal note").first().waitFor();
  await page.screenshot({ path: `screens/${where}_ticket.jpg`, type: "jpeg", quality: 55 });

  await page.goto(`${BASE}/smart-automations`);
  await page.getByRole("button", { name: /Low stock/ }).click();
  await page.locator('form button[type="submit"]').click();
  await page.getByText("Create a task").first().waitFor();
  await page.screenshot({ path: `screens/${where}_automation.jpg`, type: "jpeg", quality: 55 });

  await page.goto(`${BASE}/website#pages`);
  await page.getByRole("button", { name: "Nile Coffee", exact: true }).filter({ visible: true }).click();
  await page.getByLabel("Section title").first().waitFor();
  await page.screenshot({ path: `screens/${where}_page_editor.jpg`, type: "jpeg", quality: 55 });
}

async function run(browser, size, lang) {
  const context = await browser.newContext({ viewport: SIZES[size], isMobile: size === "phone" });
  await context.addInitScript((l) => localStorage.setItem("kha.lang", l), lang);
  const page = await context.newPage();
  const where = `${size}-${lang}`;
  for (const path of PUBLIC) await visit(page, where, path);
  await page.fill('input[name="email"]', "owner@example.com");
  await page.fill('input[name="password"]', "correct-horse");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard", { timeout: 15_000 });
  for (const path of PRIVATE) await visit(page, where, path);
  await bluesky(page, where);
  if (lang === "en") await business(page, where);
  await context.close();
}

await mkdir("screens", { recursive: true });
const browser = await chromium.launch();
const runs = Object.keys(SIZES).flatMap((size) => ["en", "ar"].map((lang) => [size, lang]));
for (const [i, r] of (await Promise.allSettled(runs.map((r) => run(browser, ...r)))).entries()) {
  if (r.status === "rejected") problems.push(`${runs[i].join("-")}: ${r.reason.message.slice(0, 400)}`);
}
await browser.close();
for (const p of [...new Set(problems)]) console.log(`PROBLEM ${p}`);
console.log(problems.length ? `${problems.length} problems` : "Every screen is fine.");
process.exit(problems.length ? 1 : 0);
