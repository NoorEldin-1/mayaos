// Our own controls and windows: by mouse, by keyboard alone, from right to left, on a phone and inside a window.
import { api, button, choices, day, dialog, expect, field, go, holds, PHONE, row, test } from "./kit.mjs";

const deal = async (page, add = "Add a deal") => {
  await go(page, "/sales");
  await button(page, add).first().click();
  await expect(dialog(page)).toBeVisible();
  return dialog(page);
};

test("a list: mouse, keys, letters, and Escape closes the list before the window", async ({ open }) => {
  const page = await open("rebrand");
  const d = await deal(page);
  const stage = field(d, "Stage");
  await stage.click();
  const list = await choices(stage);
  await expect(list).toBeVisible();
  await expect(list.getByRole("option", { selected: true })).toHaveCount(1);
  await list.getByRole("option", { name: "Proposal" }).click();
  await expect(stage).toHaveText("Proposal");
  await expect(stage).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(stage).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  const second = await stage.getAttribute("data-value");
  await page.keyboard.press("Space");
  await expect(list.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(d).toBeVisible();
  await holds(stage, second);
  await page.keyboard.press("w");
  await page.keyboard.press("Enter");
  await expect(stage).toHaveText("Won");
});

test("a date: typed, picked, moved by keys, emptied", async ({ open }) => {
  const page = await open("rebrand");
  const d = await deal(page);
  const date = field(d, "Expected close");
  await date.fill("15/03/2027");
  await holds(date, "2027-03-15");
  await date.press("ArrowDown");
  const calendar = page.getByRole("group", { name: "Choose a date" });
  await expect(calendar).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("PageDown");
  await page.keyboard.press("Enter");
  await holds(date, "2027-04-16");
  await expect(calendar).toHaveCount(0);
  await date.fill("2027-02-31");
  await holds(date, "");
  await date.fill("");
  await holds(date, "");
  await date.fill(day(3));
  await holds(date, day(3));
});

test("a number takes Arabic digits and keeps what was typed", async ({ open }) => {
  const page = await open("rebrand");
  const d = await deal(page);
  const value = field(d, "Value");
  await value.fill("١٢٥٠٫٥");
  await holds(value, "1250.5");
  await value.press("ArrowUp");
  await holds(value, "1251.5");
  await field(d, "Deal").fill("Rebrand numbers");
  await d.locator('button[type="submit"]').click();
  await expect(d).toBeHidden();
  await expect(page.locator("main")).toContainText("1,251.5");
});

test("a form that is not finished says so in our words, in both languages", async ({ open }) => {
  for (const [lang, add, words] of [["en", "Add a deal", "This field is required."], ["ar", "إضافة صفقة", "هذه الخانة مطلوبة."]]) {
    const page = await open("rebrand", { lang });
    const d = await deal(page, add);
    await d.locator('button[type="submit"]').click();
    await expect(page.locator('[role="alert"][popover]')).toHaveText(words);
    await expect(field(d, lang === "en" ? "Deal" : "الصفقة")).toBeFocused();
    await page.keyboard.type("x");
    await expect(page.locator('[role="alert"][popover]')).toHaveCount(0);
    await page.close();
  }
});

test("on a phone in Arabic a list is a sheet of large rows that fits", async ({ open }) => {
  const page = await open("rebrand", { ...PHONE, lang: "ar" });
  const d = await deal(page, "إضافة صفقة");
  const stage = field(d, "المرحلة");
  await stage.click();
  const list = await choices(stage);
  const box = await list.getByRole("option").first().boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await page.screenshot({ path: "screens/rebrand-phone-list.jpg", type: "jpeg", quality: 60 });
  await list.getByRole("option").nth(2).click();
  await expect(list).toHaveCount(0);
  const date = field(d, "الإغلاق المتوقع");
  await date.press("ArrowDown");
  await page.screenshot({ path: "screens/rebrand-phone-date.jpg", type: "jpeg", quality: 60 });
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
});

test("a question before deleting: opens by keyboard on Cancel, sends nothing when refused and once when meant", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/sales#contacts");
  await api(page, "POST", "/api/records/contacts", { name: "Rebrand contact" });
  await page.reload();
  const sent = [];
  page.on("request", (r) => r.method() === "DELETE" && sent.push(r.url()));
  const bin = button(row(page, "Rebrand contact"), "Delete Rebrand contact");
  await bin.focus();
  await page.keyboard.press("Enter");
  const ask = page.locator('[role="alertdialog"][aria-modal="true"]');
  await expect(ask).toContainText("Rebrand contact");
  await expect(button(ask, "Cancel")).toBeFocused();
  for (let i = 0; i < 7; i++) await page.keyboard.press("Tab");
  expect(await ask.evaluate((e) => e.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(bin).toBeFocused();
  expect(sent).toEqual([]);
  await page.keyboard.press("Enter");
  await button(ask, "Delete").dblclick();
  await expect(ask).toHaveCount(0);
  await expect(row(page, "Rebrand contact")).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test("one scrollbar everywhere", async ({ open }) => {
  const page = await open("rebrand");
  const d = await deal(page);
  const width = (where) => where.evaluate((e) => getComputedStyle(e, "::-webkit-scrollbar").width);
  expect(await width(page.locator("main"))).toBe("10px");
  expect(await width(d.locator("#window-body"))).toBe("10px");
  expect(await width(d.locator("textarea").first())).toBe("10px");
});

test("what a button does is told in a note of our own, never in the browser's", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/sales#contacts");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const one = page.locator("main [title], header [title]").filter({ visible: true }).first();
  const handle = await one.elementHandle();
  const words = await handle.getAttribute("title");
  await handle.hover();
  await expect(page.getByRole("tooltip")).toHaveText(words);
  expect(await handle.getAttribute("title")).toBeNull();
});

test("the menu: wide with names, narrow with pictures, and it stays as it was left", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/dashboard");
  const menu = page.locator("aside").first();
  const links = menu.locator("a[href]");
  await expect(menu).toContainText("Sales CRM");
  const count = await links.count();
  expect(count).toBeGreaterThan(30);
  await button(menu, "Collapse menu").click();
  await expect(menu).not.toContainText("Sales CRM");
  await expect(links).toHaveCount(count);
  await expect(menu.getByRole("link", { name: "Sales CRM" })).toBeVisible();
  await page.reload();
  await expect(button(menu, "Expand menu")).toHaveAttribute("aria-expanded", "false");
  await button(menu, "Expand menu").press("Enter");
  await expect(menu).toContainText("Sales CRM");
});

test("sections are found by name from the keyboard", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/dashboard");
  await expect(button(page, "Go to a section")).toBeVisible();
  await page.keyboard.press("Control+KeyK");
  const box = page.getByRole("dialog", { name: "Go to a section" });
  await box.getByRole("combobox").fill("follow-up");
  await expect(box.getByRole("option")).toContainText(["Follow-up"]);
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
  await expect(page).toHaveURL(/\/sales#follow-up$/);
  await expect(page.getByRole("tab", { name: "Follow-up" })).toHaveAttribute("aria-selected", "true");
});

test("a scene shows the work, says what is picked, and gives way to the list", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/dashboard");
  const scene = page.getByRole("region", { name: /^Scene: / });
  await expect(scene).toBeVisible();
  await expect(scene.getByRole("button", { name: /Needs you/ })).toBeVisible();
  await api(page, "POST", "/api/records/deals", { title: "Scene deal", value: 1500, stage: "new" });
  await page.reload();
  await scene.getByRole("button", { name: /^Sales/ }).click();
  await scene.getByRole("button", { name: /^Scene deal/ }).click();
  await expect(page.getByTestId("scene-panel")).toContainText("Scene deal");
  await expect(page.getByTestId("scene-panel")).toContainText("1,500");
});

test("the main sections draw their own work, and the list stays under it", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/dashboard");
  await api(page, "POST", "/api/records/deals", { title: "Drawn deal", value: 900, stage: "qualified" });
  await api(page, "POST", "/api/support/tickets", { subject: "Drawn ticket", contact_name: "Nora Drawn", priority: "urgent" });
  await api(page, "POST", "/api/records/expenses", { category: "Drawn rent", amount: 300, spent_on: day() });
  const scene = page.getByRole("region", { name: /^Scene: / });
  const told = page.getByTestId("scene-panel");

  await go(page, "/sales");
  await page.locator('section[aria-label="Qualified"] li', { hasText: "Drawn deal" }).click({ position: { x: 6, y: 6 } });
  await expect(told).toContainText("Drawn deal");
  await expect(page.locator("tbody tr", { hasText: "Drawn deal" })).toBeVisible();
  await button(page, "List").click();
  await expect(scene).toHaveCount(0);
  await expect(page.locator("tbody tr", { hasText: "Drawn deal" })).toBeVisible();
  await page.reload();
  await expect(button(page, "List")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Scene").click();
  await expect(scene).toBeVisible();

  await go(page, "/support");
  await scene.getByRole("button", { name: /^Drawn ticket/ }).click();
  await expect(told).toContainText("Nora Drawn");
  await expect(button(told, "Open and reply")).toBeVisible();

  await go(page, "/finance");
  await scene.getByRole("button", { name: /^Drawn rent/ }).click();
  await expect(told).toContainText("300");
  await button(told, "Go to the expenses").click();
  await expect(page.getByRole("tab", { name: "Expenses" })).toHaveAttribute("aria-selected", "true");

  for (const path of ["/marketing#overview", "/analytics"]) {
    await go(page, path);
    await expect(scene.first()).toBeVisible();
  }
});

test("people, time, law, growth and the machine room draw their own work too", async ({ open }) => {
  const page = await open("rebrand");
  await go(page, "/dashboard");
  const scene = page.getByRole("region", { name: /^Scene: / });
  const told = page.getByTestId("scene-panel");
  await api(page, "POST", "/api/records/employees", { name: "Drawn Person", department: "Kitchen", status: "active", leave_days: 21 });
  await api(page, "POST", "/api/records/documents", { title: "Drawn contract", kind: "contract", status: "active", content: "Text", ends_on: day(10) });
  await api(page, "POST", "/api/records/tasks", { title: "Drawn task", priority: "normal", status: "todo", due_at: new Date(Date.now() - 3_600_000).toISOString() });
  await api(page, "POST", "/api/records/projects", { name: "Drawn project", status: "active" });
  await api(page, "POST", "/api/time/entries", { description: "Drawn hours", project: "Drawn project", billable: true, started_at: `${day(-1)}T08:00:00Z`, ended_at: `${day(-1)}T10:00:00Z` });
  await api(page, "POST", "/api/automations", { name: "Drawn chain", trigger: "manual", config: {}, steps: [{ type: "notify", text: "Hello" }], active: true });
  await api(page, "POST", "/api/knowledge/documents", { title: "Drawn note", type: "article", body: "We open at nine." });

  for (const [path, name, says] of [
    ["/hr", /^Drawn Person/, "Kitchen"], ["/legal-advisor", /^Drawn contract/, "Ends soon"], ["/time#tasks", /^Drawn task/, "Late"], ["/time", /Drawn hours/, "Drawn project"],
    ["/smart-automations", /^Drawn chain/, "Notify the admins"], ["/knowledge-base", /^Drawn note/, "Article"],
  ]) {
    await go(page, path);
    await scene.getByRole("button", { name }).first().click();
    await expect(told, path).toContainText(says);
  }

  // A field that offers what fits, without the list of the browser.
  await go(page, "/time");
  const project = page.getByRole("combobox", { name: "Project or client" });
  await project.fill("drawn");
  await page.getByRole("option", { name: "Drawn project" }).click();
  await expect(project).toHaveValue("Drawn project");
});

test("the home page shows a working example, and one call at its end", async ({ open }) => {
  const page = await open(null, { ip: "10.47.0.1" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "One workspace for every AI manager" })).toBeVisible();
  const example = page.locator("#preview");
  await expect(example.getByText("Example", { exact: true })).toBeVisible();
  await example.getByRole("button", { name: /^Finance/ }).click();
  await example.getByRole("button", { name: /^Invoice 1043/ }).click();
  await expect(example).toContainText("Paid invoices leave the list of what is owed.");
  await page.locator("#how").scrollIntoViewIfNeeded();
  await expect(page.locator("#how li")).toHaveCount(3);
  const picture = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect((await page.request.get(picture)).status()).toBe(200);
  const phone = await open(null, { ip: "10.47.0.2", lang: "ar", ...PHONE });
  for (const path of ["/", "/features", "/login", "/register"]) {
    await phone.goto(path);
    await expect(phone.locator("h1").first()).toBeVisible();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});

test("the kinds of work are on the features page", async ({ open }) => {
  const page = await open(null, { ip: "10.47.0.3" });
  await page.goto("/features");
  await page.getByRole("tab", { name: "Developers" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("REST API");
});
