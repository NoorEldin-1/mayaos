// The pages anybody can open, the guides, and a key for another program.
import { BASE, PHONE, button, expect, go, test, dialog } from "./kit.mjs";

test("every public link leads to a page", async ({ open }) => {
  test.setTimeout(120_000);
  const page = await open(null, { ip: "10.45.0.1" });
  const found = new Set(["/careers", "/changelog", "/privacy", "/terms", "/soc2", "/signup"]);
  for (const start of ["/", "/features", "/docs", "/docs/getting-started", "/docs/api", "/contact", "/security", "/customers", "/compare", "/tools"]) {
    await page.goto(start);
    await expect(page.locator("h1").first()).toBeVisible();
    for (const link of await page.locator("a[href]").evaluateAll((all) => all.map((a) => new URL(a.href)).filter((u) => u.origin === location.origin).map((u) => u.pathname))) found.add(link);
  }
  expect(found.size).toBeGreaterThan(35);
  const broken = [];
  for (const path of found) {
    const status = (await page.request.get(BASE + path)).status();
    if (status >= 400) broken.push(`${status} ${path}`);
  }
  expect(broken).toEqual([]);
  // The page about certificates says nothing we cannot show.
  await page.goto("/soc2");
  await expect(page).toHaveURL(/\/security$/);
  await expect(page.locator("main")).not.toContainText(/SOC 2|ISO 27001|HIPAA/);
  page.allowed.add(404);
  expect((await page.goto("/docs/security-sso")).status()).toBe(404);
});

test("the home page says what it is and what it does with Google data", async ({ open }) => {
  const page = await open(null);
  await page.goto("/");
  const google = page.locator("#google-integration");
  await expect(google).toContainText("https://www.googleapis.com/auth/gmail.readonly");
  // Google's own sentence, open on the page and word for word.
  await expect(google).toContainText("use and transfer of information received from Google APIs to any other app will adhere to the Google API Services User Data Policy, including the Limited Use requirements.");
  await expect(page.locator("#what-it-does")).toContainText("a web-based platform for running a business");
  const arabic = await open(null, { lang: "ar", ...PHONE });
  for (const path of ["/", "/privacy-policy"]) {
    await arabic.goto(path);
    await expect(arabic.locator("#google-integration")).toContainText("الاستخدام المحدود");
    expect(await arabic.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
});

test("guides are found by group and by words, in both languages", async ({ open }) => {
  const page = await open(null, PHONE);
  await page.goto("/docs");
  await page.getByRole("searchbox", { name: "Search the guides" }).fill("credit note");
  await expect(page.locator("main li")).toHaveCount(1);
  await page.locator("main li a").click();
  await expect(page.getByRole("heading", { level: 1, name: "Finance" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole("link", { name: "All guides" }).click();
  await page.getByRole("button", { name: /^API/ }).click();
  await expect(page.locator("main li")).toHaveCount(4);
  await page.getByRole("searchbox").fill("zebra");
  await expect(page.getByText("No guide has these words.")).toBeVisible();
  const arabic = await open(null, { lang: "ar" });
  await arabic.goto("/docs/api-webhooks");
  await expect(arabic.getByRole("heading", { name: "احصل على العنوان" })).toBeVisible();
  await expect(arabic.locator("pre")).toContainText(`${BASE}/api/webhooks/automation/`);
});

test("a key made in the settings runs what it was allowed", async ({ open }) => {
  const page = await open("robots");
  await go(page, "/settings#tokens");
  await page.getByPlaceholder("My CI bot").fill("Shop");
  await page.getByRole("checkbox", { name: /Look things up in every section/ }).click();
  await page.getByRole("combobox", { name: "Expires", exact: true }).selectOption("30");
  await page.getByLabel("Requests a minute (optional)").fill("20");
  await button(page, "Generate token").click();
  const key = (await page.locator("code").filter({ hasText: "|" }).innerText()).trim();
  const line = page.locator("tbody tr").filter({ hasText: "Shop" });
  await expect(line).toContainText("20 a minute");
  const call = (action, engine = "sales") => page.request.post(`${BASE}/api/v1/${engine}/run`, { headers: { Authorization: `Bearer ${key}` }, data: { action } });
  const listed = await call("list_customers");
  expect(listed.status()).toBe(200);
  expect((await (await call("create_invoice", "finance")).json()).reason_code).toBe("INSUFFICIENT_ABILITY");
  // The reference shows what the API says about itself.
  await page.goto("/docs/api");
  await page.locator("summary").filter({ hasText: "/finance/run" }).click();
  await expect(page.locator("details[open] li").filter({ hasText: "record_payment" })).toContainText("write");
  await expect(page.locator("details[open] li").filter({ hasText: "get_revenue_report" })).toContainText("read");
  await page.screenshot({ path: "screens/docs_api.png" });
  await go(page, "/settings#tokens");
  await line.getByRole("button", { name: "Revoke" }).click();
  await expect(dialog(page)).toContainText("lose access immediately");
  await button(dialog(page), "Revoke").click();
  await expect(line).toHaveCount(0);
  expect((await call("list_customers")).status()).toBe(401);
});

test("search engines and researchers are told where to look", async ({ open }) => {
  test.setTimeout(120_000);
  const { request } = await open(null, { ip: "10.45.0.2" });
  const robots = await (await request.get(`${BASE}/robots.txt`)).text();
  for (const line of ["Disallow: /sales", "Disallow: /admin", "Disallow: /invoice/", `Sitemap: ${BASE}/sitemap.xml`]) expect(robots).toContain(line);
  const map = await request.get(`${BASE}/sitemap.xml`);
  expect(map.headers()["content-type"]).toContain("application/xml");
  const pages = [...(await map.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
  expect(pages.length).toBeGreaterThan(30);
  const hidden = robots.split("\n").filter((l) => l.startsWith("Disallow: ")).map((l) => l.slice(10));
  const wrong = [];
  for (const url of pages) {
    const answer = await request.get(url, { maxRedirects: 0 });
    const path = new URL(url).pathname;
    if (answer.status() !== 200) wrong.push(`${answer.status()} ${path}`);
    if (hidden.some((rule) => (rule.endsWith("$") ? path === rule.slice(0, -1) : path.startsWith(rule)))) wrong.push(`hidden ${path}`);
  }
  expect(wrong).toEqual([]);
  const security = await (await request.get(`${BASE}/security.txt`)).text();
  expect(security).toContain(`Contact: ${BASE}/contact`);
  const days = (Date.parse(/Expires: (.*)/.exec(security)[1]) - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(30);
  expect(days).toBeLessThan(366);
});

test("pages carry their headers, and another host leads to the right one", async ({ open }) => {
  const { request } = await open(null, { ip: "10.45.0.3" });
  const page = await request.get(`${BASE}/login`, { headers: { "X-Correlation-Id": "abc-123-DEF" } });
  expect(page.headers()).toMatchObject({ "x-correlation-id": "abc-123-DEF", "x-content-type-options": "nosniff", "x-frame-options": "SAMEORIGIN", "x-xss-protection": "0" });
  expect(page.headers()["strict-transport-security"]).toBeUndefined();
  const secure = await request.get(`${BASE}/login`, { headers: { "X-Forwarded-Proto": "https", "X-Correlation-Id": "not a name" } });
  expect(secure.headers()["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains; preload");
  expect(secure.headers()["x-correlation-id"]).toMatch(/^[0-9a-f-]{36}$/);
  const moved = await request.get(`${BASE}/pricing?x=1`, { headers: { "X-Forwarded-Host": "www.maya.example.com" }, maxRedirects: 0 });
  expect([moved.status(), moved.headers().location]).toEqual([301, "http://maya.example.com/pricing?x=1"]);
  expect((await request.get(`${BASE}/pricing`, { headers: { "X-Forwarded-Host": "maya.example.com" }, maxRedirects: 0 })).status()).toBe(200);
});

test("a visit that is measured sends its numbers once, when it ends", async ({ open }) => {
  const page = await open(null, { ip: "10.45.0.4" });
  await page.route("**/api/page-props", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, json: { ...(await answer.json()), rum: { enabled: true, sample_rate: 1 } } });
  });
  await page.addInitScript(() => {
    window.sent = [];
    navigator.sendBeacon = (url, body) => { window.sent.push([url, body]); return true; };
  });
  await page.goto("/pricing");
  await expect(page.locator("h1").first()).toBeVisible();
  await page.locator("h1").first().click();
  await expect(async () => {
    const batches = await page.evaluate(async () => {
      window.dispatchEvent(new Event("pagehide"));
      return Promise.all(window.sent.map(async ([url, body]) => ({ url, ...JSON.parse(await body.text()) })));
    });
    expect(batches[0].url).toBe("/api/rum");
    const metrics = batches.flatMap((b) => b.metrics);
    expect(metrics.map((m) => m.name)).toContain("TTFB");
    expect(metrics[0].path).toBe("/pricing");
    const answer = await page.request.post(`${BASE}/api/rum`, { data: { nav: batches[0].nav, conn: batches[0].conn, metrics: batches[0].metrics } });
    expect(answer.status()).toBe(204);
  }).toPass({ timeout: 15_000 });
});

test("an address that leads nowhere says so and shows the ways on", async ({ open }) => {
  const visitor = await open(null, { ip: "10.45.0.5", ...PHONE });
  visitor.allowed.add(404);
  const answer = await visitor.goto("/nothing-here/at-all");
  expect(answer.status()).toBe(404);
  await expect(visitor.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(visitor.locator('meta[name="robots"]').first()).toHaveAttribute("content", /noindex/);
  await expect(visitor.getByRole("link", { name: "Go to the home page" })).toHaveAttribute("href", "/");
  await expect(visitor.getByRole("link", { name: "Guides" })).toHaveAttribute("href", "/docs");
  await expect(visitor.locator("main")).not.toContainText(/node_modules|Error:/);
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const page = await open("robots", { lang: "ar" });
  page.allowed.add(404);
  await page.goto("/app/dashboard");
  await expect(page.getByRole("heading", { name: "الصفحة غير موجودة" })).toBeVisible();
  await expect(page.getByRole("link", { name: "العودة إلى مركز القيادة" })).toHaveAttribute("href", "/command-center");
});
