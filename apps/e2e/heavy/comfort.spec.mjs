// The parts that every page shares: questions before what matters, the thread of tabs, fields in focus, and pages that fill a wide window.
import { api, button, expect, go, PHONE, question, row, sure, test } from "./kit.mjs";

test("signing out is asked first: Cancel stays, the button leaves", async ({ open }) => {
  // A sign-in of its own, because leaving ends it.
  const page = await open(null, { ip: "10.48.0.1" });
  await page.goto("/login");
  await page.fill('input[name="email"]', "rebrand@example.com");
  await page.fill('input[name="password"]', "correct-horse");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard");
  const sent = [];
  page.on("request", (r) => /logout/.test(r.url()) && sent.push(r.url()));
  const leave = async () => {
    await page.getByRole("banner").getByRole("button", { expanded: false }).last().click();
    await page.getByRole("menuitem", { name: /^(Sign out|Log out)$/i }).click();
  };
  await leave();
  await expect(question(page)).toContainText("Sign out?");
  await expect(button(question(page), "Cancel")).toBeFocused();
  await page.screenshot({ path: "screens/comfort-sign-out.png" });
  await button(question(page), "Cancel").click();
  await expect(question(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(sent).toEqual([]);
  await leave();
  await sure(page, "Sign out");
  await expect(page).not.toHaveURL(/dashboard/);
  expect(sent).toHaveLength(1);
});

test("an invoice changes only after the question is answered", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/finance#invoices");
  await api(page, "POST", "/api/records/invoices", { customer_name: "Calm Cafe", items: [{ description: "Beans", quantity: 1, unit_price: 10 }] });
  await page.reload();
  const line = row(page, "Calm Cafe");
  await button(line, "Mark as sent").click();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(line).toContainText("Draft");
  await button(line, "Mark as sent").click();
  await sure(page, "Yes, it was sent");
  await expect(line).toContainText("Sent");
  await button(line, "Void").click();
  await expect(question(page)).toContainText("cannot be opened again");
  await button(question(page), "Cancel").click();
  await expect(line).toContainText("Sent");
});

for (const lang of ["en", "ar"]) {
  test(`tabs: the thread carries the open part, and one button shows all of them (${lang})`, async ({ open }) => {
    const page = await open("rebrand", { lang });
    const under = () => page.evaluate(() => {
      const list = document.querySelector('[role="tablist"]');
      const on = list.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const dot = list.parentElement.querySelector(":scope > svg circle").getBoundingClientRect();
      return Math.abs(on.left + on.width / 2 - (dot.left + dot.width / 2));
    });
    await go(page, "/finance");
    await expect(page.getByRole("tab", { selected: true })).toBeVisible();
    await expect(page.getByRole("tablist").locator("xpath=..").locator(":scope > svg circle")).toBeVisible();
    await expect.poll(under).toBeLessThan(3);
    await page.getByRole("tab").nth(4).click();
    await expect.poll(under).toBeLessThan(3);
    await page.screenshot({ path: `screens/comfort-tabs-${lang}.png` });

    const phone = await open("rebrand", { ...PHONE, lang });
    await go(phone, "/finance");
    await expect(phone.getByRole("tab", { selected: true })).toBeVisible();
    const all = phone.getByRole("button", { name: lang === "ar" ? "كل الأجزاء" : "All parts", exact: true });
    await all.click();
    const list = phone.getByRole("list", { name: lang === "ar" ? "كل الأجزاء" : "All parts" });
    await expect(list.getByRole("button")).toHaveCount(await phone.getByRole("tab").count());
    await phone.screenshot({ path: `screens/comfort-tabs-all-${lang}.png` });
    await list.getByRole("button", { name: lang === "ar" ? "التقارير" : "Reports" }).click();
    await expect(list).toHaveCount(0);
    await expect(phone).toHaveURL(/#reports$/);
    await expect(phone.getByRole("tab", { selected: true })).toBeInViewport();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

for (const theme of ["light", "dark"]) {
  test(`a field in focus: its own box lights up softly, with no second box inside (${theme})`, async ({ open }) => {
    const page = await open("rebrand");
    await page.addInitScript((t) => { try { localStorage.setItem("kha.theme", t); } catch { /* a page without storage */ } }, theme);
    const look = (on) => on.evaluate((e) => { const s = getComputedStyle(e); return { shadow: s.boxShadow, border: s.borderTopColor, under: s.borderBottomColor }; });
    await go(page, "/settings");
    const name = page.locator("#org-name");
    const before = await look(name);
    await name.focus();
    await expect.poll(async () => (await look(name)).border).not.toBe(before.border);
    await expect.poll(async () => (await look(name)).shadow).toContain("0px 0px 0px 3px");
    await expect(name).toHaveCSS("border-top-color", theme === "dark" ? "rgb(250, 125, 172)" : "rgb(181, 28, 104)");
    const accent = (await look(name)).border;
    await page.screenshot({ path: `screens/comfort-focus-${theme}.png` });

    await page.keyboard.press("Control+k");
    const find = page.getByRole("combobox", { name: "Name of a section" });
    await expect(find).toBeFocused();
    expect((await look(find)).shadow).toBe("none");
    const line = find.locator("xpath=..");
    await expect.poll(async () => (await look(line)).under).toBe(accent);
    await page.screenshot({ path: `screens/comfort-focus-find-${theme}.png` });
  });
}

test("a wide window, or a zoomed-out one, is filled", async ({ open }) => {
  const page = await open("rebrand", { viewport: { width: 2560, height: 1300 } });
  for (const path of ["/dashboard", "/billing", "/settings", "/settings#notifications", "/profile?section=workspace", "/finance#reports", "/sales", "/operations-hub#settings"]) {
    await go(page, path);
    await expect(page.locator("main h1").first()).toBeVisible();
    // The widest card of the page against the room the page has.
    await expect.poll(() => page.evaluate(() => {
      const main = document.querySelector("main");
      const s = getComputedStyle(main);
      const room = main.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
      const cards = [...main.querySelectorAll("*")].map((e) => [e, e.getBoundingClientRect()]).filter(([e, b]) => b.height > 40 && parseFloat(getComputedStyle(e).borderTopLeftRadius) >= 12 && parseFloat(getComputedStyle(e).borderTopWidth) > 0).map(([, b]) => b);
      return cards.length ? (Math.max(...cards.map((b) => b.right)) - Math.min(...cards.map((b) => b.left))) / room : 0;
    }), { message: path }).toBeGreaterThan(0.85);
    await page.screenshot({ path: `screens/comfort-wide${path.replace(/[/#?=]/g, "_")}.jpg`, type: "jpeg", quality: 60 });
  }
  const visitor = await open(null, { ip: "10.48.0.2", viewport: { width: 2560, height: 1300 } });
  for (const path of ["/", "/pricing", "/features", "/about", "/contact", "/privacy-policy"]) {
    await visitor.goto(path);
    await expect(visitor.locator("main h1").first()).toBeVisible();
    const share = await visitor.evaluate(() => { const b = document.querySelector("main h1").closest(".max-w-site").getBoundingClientRect(); return b.width / window.innerWidth; });
    expect(share, path).toBeGreaterThan(0.8);
    await visitor.screenshot({ path: `screens/comfort-wide-site${path.replace(/\//g, "_")}.jpg`, type: "jpeg", quality: 60 });
  }
});
