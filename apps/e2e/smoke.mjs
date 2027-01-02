// Opens every screen in English and Arabic, on a desktop and a small phone, and fails on anything broken.
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const BASE = "http://localhost:3000";
const PUBLIC = [
  "/", "/pricing", "/agent", "/tools", "/evaluate", "/compare", "/enterprise", "/hiring", "/blog", "/news", "/terms-of-service", "/privacy-policy", "/features", "/about", "/contact",
  "/docs", "/docs/getting-started", "/docs/api-actions", "/docs/api", "/status", "/customers", "/security", "/dpa", "/marketing-report/smokereport", "/unsubscribe/smokeemail", "/data-deletion-instructions", "/help/smoketest", "/s/smoketest", "/call/smoketest", "/quote/smokequote", "/quote/smokequote2", "/invoice/smokeinvoice", "/contract/smokecontract", "/job/smokejob", "/rate/smokerate", "/review/smoketest", "/register", "/forgot-password", "/login",
];
const PRIVATE = [
  "/dashboard", "/command-center", "/calendar", "/inbox", "/marketing", "/marketing#overview", "/marketing#content", "/marketing#timeline", "/marketing#campaigns", "/marketing#ads", "/marketing#email", "/marketing#reports", "/strategy", "/analytics", "/media", "/ads", "/ads-manager", "/tiktok-ads-manager", "/linkedin-ads-manager",
  "/twitter-ads-manager", "/google-ads-manager", "/integrations", "/integrations#apps", "/profile", "/profile?section=subscription", "/profile?section=workspace", "/profile?section=notifications", "/profile?section=security", "/billing", "/settings", "/settings/team", "/settings#email", "/settings#tokens", "/admin", "/admin/users", "/admin#tenants", "/admin#plans", "/admin#licenses", "/admin#keys", "/admin#models", "/admin#usage", "/admin#prompts", "/admin#legal", "/admin#log", "/admin#settings", "/posts/ctestpost1",
  "/operations-hub", "/operations-hub#settings", "/operations-hub#approvals", "/operations-hub#numbers", "/operations-hub#hub", "/sales", "/sales#leads", "/sales#contacts", "/sales#forecast", "/sales#follow-up", "/sales#quotes", "/sales#performance", "/hr", "/hr#leaves", "/hr#hiring", "/hr#me", "/hr#attendance", "/hr#payslips", "/hr#papers", "/hr#reviews", "/finance", "/finance#invoices", "/finance#collections", "/finance#ledger", "/finance#assistant", "/finance#settings", "/finance#expenses", "/finance#bank", "/finance#recurring", "/finance#budgets", "/finance#reports",
  "/products", "/products#services", "/products#warehouses", "/products#settings", "/products#stock", "/products#orders", "/products#procedures", "/products#purchases", "/products#suppliers", "/products#insights", "/warehouse", "/warehouse#items", "/warehouse#places", "/warehouse#shipments", "/warehouse#assistant", "/warehouse#autopilot", "/time", "/time#tasks", "/time#shifts", "/time#projects", "/time#timesheet", "/legal-advisor", "/legal-advisor#templates", "/legal-advisor#dates", "/support", "/support#articles", "/support#help", "/support#macros", "/support#team", "/call-center", "/call-center#setup", "/call-center#appointments", "/call-center#insights",
  "/website", "/website#pages", "/website#watch", "/smart-automations", "/smart-automations#runs", "/smart-automations#rules", "/operations-hub#goals", "/operations-hub#week", "/reputation-intelligence", "/reputation-intelligence#reviews", "/reputation-intelligence#ask", "/reputation-intelligence#health", "/reputation-intelligence#sources", "/reputation-intelligence#reports", "/reputation-intelligence#guard", "/google-scoring", "/google-scoring#tools", "/google-scoring#competitors", "/usage", "/usage#plan", "/usage#people", "/ai-agent", "/knowledge-base", "/onboarding", "/brand-voice", "/brand-voice#profile",
];
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 360, height: 640 } };
const problems = [];
const controls = {};
let read = 0;

/** Runs in the page: words whose colour is too near to what lies behind them (4.5 to 1, or 3 to 1 when large). Words over pictures and mixed colours are left to the eye. */
function faint() {
  const read = (c) => { const m = c.match(/^rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [r, g, b, a]; };
  const over = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const light = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const behind = (el) => {
    const layers = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      // The lights behind the whole page are too faint to count.
      if ((s.backgroundImage !== "none" && !e.matches(".app-lights")) || Number(s.opacity) < 1) return null;
      const c = read(s.backgroundColor);
      if (!c) return null;
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) return layers.reduceRight((under, c2) => over(c2, under), [0, 0, 0]);
    }
    return null;
  };
  const found = new Set();
  let measured = 0;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    const words = walk.currentNode.textContent.trim();
    if (words.length < 2 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest("svg, [aria-hidden=true], :disabled, [aria-disabled=true], iframe, .sr-only")) continue;
    const s = getComputedStyle(el);
    const color = read(s.color);
    const back = behind(el);
    if (!color || !back) continue;
    const [a, b] = [light(over(color, back)), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    measured++;
    const size = parseFloat(s.fontSize);
    if (ratio < (size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5)) found.add(`${ratio.toFixed(1)} "${words.slice(0, 40)}" ${String(el.className).slice(0, 60)}`);
  }
  return { lines: [...found].slice(0, 6), measured };
}

async function visit(page, where, path) {
  const report = (text) => problems.push(`${where} ${path}: ${text}`);
  const onError = (e) => report(`crash: ${e.message.slice(0, 300)}`);
  const onConsole = (m) => m.type() === "error" && !m.text().startsWith("Failed to load resource") && report(`console: ${m.text().slice(0, 300)}`);
  const onResponse = (r) => r.url().startsWith(BASE) && r.status() >= 400 && report(`${r.status()} ${r.request().method()} ${r.url().slice(BASE.length)}`);
  // The browser's own messages are never shown, but for leaving a page with work on it.
  const onDialog = (d) => { if (d.type() !== "beforeunload") report(`a message of the browser: ${d.type()}`); void d.accept(); };
  page.on("pageerror", onError).on("console", onConsole).on("response", onResponse).on("dialog", onDialog);
  try {
    // A change of the #part alone does not load the page again.
    if (path.includes("#")) await page.goto("about:blank");
    await page.goto(BASE + path, { waitUntil: "load" });
    // Screens that poll never go quiet.
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    const { extra, text, at } = await page.evaluate(() => {
      const root = document.documentElement;
      return { extra: Math.max(...[root, ...[...document.querySelectorAll("main")].filter((e) => getComputedStyle(e).overflowX !== "clip")].map((e) => e.scrollWidth - e.clientWidth)), text: document.body.innerText.trim().length, at: location.pathname };
    });
    // What a person can press, open or fill here: compared with the run before the redesign.
    controls[path] ??= new Set();
    for (const name of await page.evaluate(() => [...document.querySelectorAll('button, a[href], [role="tab"], [role="switch"], [role="checkbox"], [role="combobox"], input, select, textarea')]
      .filter((e) => e.getClientRects().length).map((e) => (e.getAttribute("aria-label") || e.labels?.[0]?.innerText || e.innerText || e.placeholder || e.title || e.name || "").replace(/\s+/g, " ").replace(/\d[\d.,:]*/g, "#").trim().slice(0, 80)).filter(Boolean))) controls[path].add(`${where} ${name}`);
    // Every control is our own: what the browser draws by itself is a fault.
    const native = await page.evaluate(() => [...document.querySelectorAll("select, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week], input[type=number], input[type=checkbox], input[type=radio], input[type=color], input[type=range], input[type=file]")]
      .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).opacity !== "0" && !e.closest("[aria-hidden=true]"); }).map((e) => e.outerHTML.slice(0, 80)));
    if (native.length) report(`${native.length} native controls: ${native[0]}`);
    const { lines, measured } = await page.evaluate(faint);
    read += measured;
    for (const line of lines) report(`hard to read: ${line}`);
    if (at !== path.split(/[?#]/)[0]) report(`ended at ${at}`);
    if (text < 40) report("the page is empty");
    if (extra > 1) report(`${extra}px wider than the screen`);
    await page.screenshot({ path: `screens/${where}${path.replace(/[/#?=]/g, "_")}.jpg`, type: "jpeg", quality: 55 });
  } catch (e) {
    report(e.message.slice(0, 300));
  } finally {
    page.off("pageerror", onError).off("console", onConsole).off("response", onResponse).off("dialog", onDialog);
  }
}

/** Bluesky is the one channel connected with a form of our own. */
async function bluesky(page, where) {
  await page.goto(`${BASE}/integrations`);
  await page.getByRole("tab").nth(1).click();
  // The scene above the list draws it too.
  await page.getByRole("button", { name: "Bluesky" }).and(page.locator(':not([role="region"] *)')).click();
  await page.fill('[role="dialog"] input[name="handle"]', "maya.bsky.social");
  await page.fill('[role="dialog"] input[name="app_password"]', "x");
  // A trial click fails when the button is hidden, covered or disabled.
  await page.locator('[role="dialog"] button[type="submit"]').click({ trial: true, timeout: 5000 });
  await page.screenshot({ path: `screens/${where}_bluesky.jpg`, type: "jpeg", quality: 55 });
}

async function run(browser, size, lang, theme) {
  const context = await browser.newContext({ viewport: SIZES[size], isMobile: size === "phone" });
  await context.addInitScript(([l, t]) => { if (location.protocol !== "http:") return; localStorage.setItem("kha.lang", l); if (t === "light") localStorage.setItem("kha.theme", t); }, [lang, theme]);
  const page = await context.newPage();
  // Dark is what opens by itself, so only the light one is named.
  const where = `${size}-${lang}${theme === "light" ? "-light" : ""}`;
  for (const path of PUBLIC) await visit(page, where, path);
  await context.addCookies(signed);
  for (const path of PRIVATE) await visit(page, where, path);
  await bluesky(page, where);
  await context.close();
}

await mkdir("screens", { recursive: true });
const browser = await chromium.launch();
// Signed in once: as many at the same moment as there are runs are held back as guessing.
const door = await browser.newPage();
await door.goto(`${BASE}/login`);
await door.fill('input[name="email"]', "owner@example.com");
await door.fill('input[name="password"]', "correct-horse");
await door.click('button[type="submit"]');
await door.waitForURL("**/dashboard", { timeout: 15_000 });
const signed = await door.context().cookies();
await door.close();
const runs = [...Object.keys(SIZES).flatMap((size) => ["en", "ar"].map((lang) => [size, lang, "dark"])), ["desktop", "en", "light"], ["phone", "ar", "light"]];
for (const [i, r] of (await Promise.allSettled(runs.map((r) => run(browser, ...r)))).entries()) {
  if (r.status === "rejected") problems.push(`${runs[i].join("-")}: ${r.reason.message.slice(0, 400)}`);
}
await browser.close();
await writeFile("screens/controls.json", JSON.stringify(controls, (k, v) => (v instanceof Set ? [...v].sort() : v)));
console.log(`${read} pieces of text measured for contrast.`);
for (const p of [...new Set(problems)]) console.log(`PROBLEM ${p}`);
console.log(problems.length ? `${problems.length} problems` : "Every screen is fine.");
process.exit(problems.length ? 1 : 0);
