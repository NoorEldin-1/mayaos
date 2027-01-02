// The parts that every page shares: questions before what matters, the thread of tabs, fields in focus, and pages that fill a wide window.
import { api, button, dialog, expect, field, go, PHONE, question, row, sure, test } from "./kit.mjs";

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

test("a window has the room its form needs: lines as a table, the buttons in sight, and larger on request", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/finance#invoices");
  await button(page, "New invoice").first().click();
  const d = dialog(page);
  const box = async () => d.boundingBox();
  await expect.poll(async () => (await box()).width).toBeGreaterThan(1000);
  const save = d.locator('button[type="submit"]');
  const inside = async () => { const [a, b] = [await box(), await save.boundingBox()]; return b.y >= a.y && b.y + b.height <= a.y + a.height + 1; };
  expect(await inside()).toBe(true);
  // One line of the table: everything about it stands side by side, and its sum is counted.
  const tops = async () => Promise.all(["Description", "Quantity", "Unit price", "Discount"].map(async (n) => Math.round((await field(d, n).first().boundingBox()).y)));
  const at = await tops();
  expect(Math.max(...at) - Math.min(...at)).toBeLessThan(6);
  await field(d, "Description").fill("Beans");
  await field(d, "Quantity").fill("3");
  await field(d, "Unit price").fill("50");
  await expect(d.locator("output").first()).toHaveText("150");
  await button(d, "Add a line").click();
  await expect(field(d, "Description").nth(1)).toBeFocused();
  await page.screenshot({ path: "screens/comfort-window-invoice.png" });
  // No field stands alone beside an empty place.
  const holes = await d.locator(".form-grid").evaluate((grid) => {
    const all = [...grid.children].map((e) => e.getBoundingClientRect());
    const full = grid.getBoundingClientRect().width;
    const rows = new Map();
    for (const b of all) rows.set(Math.round(b.top), (rows.get(Math.round(b.top)) ?? 0) + b.width);
    return [...rows.values()].filter((w) => w < full * 0.9).length;
  });
  expect(holes).toBe(0);
  await button(d, "Make the window larger").click();
  await expect.poll(async () => (await box()).width).toBeGreaterThan(1380);
  expect(await inside()).toBe(true);
  await page.screenshot({ path: "screens/comfort-window-full.png" });
  await button(d, "Make the window smaller").click();
  await expect.poll(async () => (await box()).width).toBeLessThan(1200);
  // What was typed is still there, and leaving asks about it.
  await expect(field(d, "Description").first()).toHaveValue("Beans");
  await page.keyboard.press("Escape");
  await button(page, "Discard").click();
  await expect(d).toHaveCount(0);

  const phone = await open("rebrand", { ...PHONE, lang: "ar" });
  await go(phone, "/finance#invoices");
  await button(phone, "فاتورة جديدة").first().click();
  await expect(dialog(phone).locator('button[type="submit"]')).toBeInViewport();
  await phone.screenshot({ path: "screens/comfort-window-phone.png" });
});

test("a text area grows with what is written, and the first line stays in sight", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/ai-agent");
  const say = page.getByLabel("Your message");
  const height = async (on) => (await on.boundingBox()).height;
  const first = await height(say);
  expect(first).toBeGreaterThan(60);
  await say.fill(Array.from({ length: 6 }, (_, i) => `Line ${i + 1} of a longer request`).join("\n"));
  await expect.poll(() => height(say)).toBeGreaterThan(first + 40);
  // All of it is seen, without scrolling inside.
  expect(await say.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "screens/comfort-writing.png" });
  // A very long one scrolls inside, and the button to send it stays on the page.
  await say.fill("word ".repeat(700));
  await expect(button(page, "Send")).toBeInViewport();
  await say.fill("");
  await expect.poll(() => height(say)).toBeLessThanOrEqual(first + 1);
  await expect(say).toHaveCSS("resize", "none");

  await go(page, "/support");
  await button(page, "Open a ticket").first().click();
  const long = dialog(page).locator("textarea").first();
  const before = await height(long);
  await long.fill(Array.from({ length: 10 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await expect.poll(() => height(long)).toBeGreaterThan(before + 40);
});

for (const lang of ["en", "ar"]) {
  test(`sign-in: a day plays beside the form, can be stopped, and never holds the form back (${lang})`, async ({ open }) => {
    const page = await open(null, { lang, ip: `10.48.0.${lang === "en" ? 3 : 4}` });
    await page.goto("/login");
    await expect(page.locator('input[name="email"]')).toBeFocused();
    const story = page.locator("aside ol");
    await expect(story).toContainText(lang === "en" ? "A customer asks where the order is" : "عميل يسأل أين وصل طلبه");
    // Pressing a section plays its own story.
    await button(page, lang === "en" ? "Finance" : "المالية").click();
    await expect(story).toContainText(lang === "en" ? "A reminder is drafted" : "رسالة تذكير مكتوبة");
    await page.waitForTimeout(4200);
    await page.screenshot({ path: `screens/comfort-sign-in-${lang}.png` });
    // By itself it goes on to the next one, until it is stopped.
    await expect(story).toContainText(lang === "en" ? "A ticket waits for an answer" : "تذكرة تنتظر الرد", { timeout: 9000 });
    await button(page, lang === "en" ? "Pause the example" : "إيقاف المثال").click();
    await page.waitForTimeout(7500);
    await expect(story).toContainText(lang === "en" ? "A ticket waits for an answer" : "تذكرة تنتظر الرد");
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 768], [360, 740]]) {
      await page.setViewportSize({ width, height });
      expect(await wide(), `${width}`).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `screens/comfort-sign-in-${lang}-${width}.png` });
      // A short screen still shows the scene at a readable size, all on one screen.
      if (height === 720) {
        expect((await page.locator(".auth-scene > div").first().boundingBox()).width).toBeGreaterThan(400);
        expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
      }
    }
    await expect(page.locator('button[type="submit"]')).toBeVisible();
  });
}
