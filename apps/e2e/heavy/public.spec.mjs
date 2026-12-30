// The pages anybody can open, the guides, and a key for another program.
import { BASE, PHONE, button, expect, go, test } from "./kit.mjs";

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
  await page.getByLabel("Expires", { exact: true }).selectOption("30");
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
  page.once("dialog", (d) => d.accept());
  await line.getByRole("button", { name: "Revoke" }).click();
  await expect(line).toHaveCount(0);
  expect((await call("list_customers")).status()).toBe(401);
});
