// The same work in Arabic on a small phone: nothing may be cut off, hidden or left in English.
import { api, button, day, dialog, expect, field, fill, go, PHONE, put, row, so, sure, test, toast } from "./kit.mjs";

// A failure here keeps every request and click, to tell a slow machine from a lost press.
test.use({ trace: "retain-on-failure" });

const start = (open) => open("mini", { ...PHONE, lang: "ar" });
const fits = async (page, name) => {
  await page.screenshot({ path: `screens/phone-ar-${name}.jpg`, type: "jpeg", quality: 60 });
  const wide = await page.evaluate(() => {
    const d = document.querySelector('[role="dialog"]');
    return [document.documentElement, ...document.querySelectorAll("main"), ...(d ? [d, d.lastElementChild] : [])].map((e) => e.scrollWidth - e.clientWidth);
  });
  expect(Math.max(...wide), `${name} is wider than the phone`).toBeLessThanOrEqual(1);
};
const send = async (page, values, error) => {
  const d = dialog(page);
  await fill(d, values);
  await d.locator('button[type="submit"]').click();
  if (error) await expect(d).toContainText(error);
  else await expect(d).toBeHidden();
};

test("sales", async ({ open }) => {
  const page = await start(open);
  await go(page, "/sales#contacts");
  await button(page, "إضافة عميل").first().click();
  await fits(page, "contact-form");
  page.allowed.add(422);
  await send(page, { "الاسم": "شركة النيل للتجارة والتوزيع والخدمات اللوجستية المتكاملة", "البريد الإلكتروني": "a@b" }, "اكتب بريدًا إلكترونيًا صحيحًا.");
  await send(page, { "البريد الإلكتروني": "very.long.address.of.a.customer@subdomain.example.com", "الهاتف": "+20 100 111 2222" });
  await expect(row(page, "شركة النيل")).toBeVisible();
  await fits(page, "contacts");
  await button(page, "شركة النيل للتجارة والتوزيع والخدمات اللوجستية المتكاملة").click();
  await fits(page, "contact");
  await go(page, "/sales");
  await button(page, "إضافة صفقة").click();
  await send(page, { "الصفقة": "توريد القهوة الشهري لكل الفروع", "القيمة": "125000.75" });
  await fits(page, "pipeline");
  await button(page, "توريد القهوة الشهري لكل الفروع").click();
  await button(page, "اقترح الخطوة التالية").click();
  await expect(page.getByText("Call about توريد القهوة الشهري لكل الفروع")).toBeVisible();
  await fits(page, "deal");
});

test("products, an order and its invoice", async ({ open }) => {
  const page = await start(open);
  await go(page, "/products");
  await button(page, "إضافة منتج").first().click();
  await fits(page, "product-form");
  await send(page, { "الاسم": "بن أرابيكا", "السعر": "650" });
  await go(page, "/products#stock");
  await button(page, "حركة مخزون").click();
  await send(page, { "المنتج": "بن أرابيكا", "الكمية": "3" });
  await fits(page, "stock");
  await go(page, "/products#orders");
  await button(page, "طلب جديد").first().click();
  await put(dialog(page), "بن أرابيكا", "أضف بندًا إلى الطلب");
  await fits(page, "order-form");
  page.allowed.add(422);
  await send(page, { "الكمية": "9", "العميل": "شركة النيل للتجارة والتوزيع والخدمات اللوجستية المتكاملة" }, "المتاح من بن أرابيكا هو 3 فقط، والمطلوب 9.");
  await send(page, { "الكمية": "2", "عنوان التوصيل": "١٢ شارع النيل، الدور الثالث، المعادي، القاهرة" });
  await expect(row(page, so(1))).toContainText("جديد");
  await fits(page, "orders");
  await button(page, so(1)).click();
  await expect(page.getByText("المعادي")).toBeVisible();
  await fits(page, "order");
  await page.getByRole("tab", { name: "السجل", exact: true }).click();
  await expect(page.getByText("تم تسجيل الطلب")).toBeVisible();
  await go(page, "/products#procedures");
  await button(page, `استلام ${so(1)}`).filter({ visible: true }).click();
  await button(page, `قائمة التجهيز ${so(1)}`).filter({ visible: true }).click();
  await fits(page, "picking-list");
  await page.keyboard.press("Escape");
  await button(page, `الملصقات ${so(1)}`).filter({ visible: true }).click();
  await button(dialog(page), "إنشاء الملصقات").click();
  await expect(dialog(page).locator("#labels .label")).toHaveCount(1);
  await fits(page, "labels");
  await page.keyboard.press("Escape");
  await fits(page, "queues");
  await go(page, "/products#orders");
  await button(page, so(1)).click();
  await button(page, "إنشاء فاتورة").click();
  await button(dialog(page), "إنشاء الفاتورة").click();
  await page.getByRole("link", { name: "فتح في المالية" }).click();
  await page.waitForURL("**/finance#invoices");
  await expect(page.locator("#invoice")).toContainText("1,482");
  await fits(page, "invoice");
});

test("a ticket, an automation, a page, a shift and the agent", async ({ open }) => {
  const page = await start(open);
  await go(page, "/support");
  await button(page, "فتح تذكرة").first().click();
  await fits(page, "ticket-form");
  await dialog(page).locator("input").first().fill("الطلب متأخر");
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page)).toBeHidden();
  await fits(page, "ticket");
  await go(page, "/smart-automations");
  await page.getByRole("button", { name: /^منشور أسبوعي/ }).click();
  await fits(page, "automation");
  await go(page, "/website#pages");
  await button(page, "إنشاء صفحة").first().click();
  await dialog(page).locator("textarea").fill("محمصة قهوة للمكاتب في القاهرة");
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page)).toBeHidden();
  await fits(page, "page-editor");
  await button(page, "نشر").click();
  await fits(page, "question");
  await sure(page, "نشر");
  const url = await page.getByRole("link", { name: /\/s\// }).first().getAttribute("href");
  const visitor = await open(null, { ...PHONE, lang: "ar" });
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { level: 1 })).toBeVisible();
  await fits(visitor, "public-page");
  await go(page, "/hr");
  await button(page, "إضافة موظف").first().click();
  await fits(page, "employee-form");
  await dialog(page).locator("input").first().fill("علي حسن");
  await dialog(page).locator('button[type="submit"]').click();
  await expect(dialog(page)).toBeHidden();
  await go(page, "/time#shifts");
  await button(page, "إضافة وردية").click();
  await fits(page, "shift-form");
  await go(page, "/ai-agent");
  await page.locator("main textarea").fill("كم عميل لدينا؟");
  await button(page, "إرسال").click();
  await expect(page.getByText("You said: كم عميل لدينا؟")).toBeVisible();
  await fits(page, "agent");
  await go(page, "/finance");
  await button(page, "وكيل الذكاء الاصطناعي").click();
  await expect(dialog(page).locator("textarea")).toBeVisible();
  await fits(page, "agent-panel");
  await button(dialog(page), "إغلاق").click();
  await expect(dialog(page)).toHaveCount(0);
});

test("the warehouse", async ({ open }) => {
  const page = await start(open);
  await go(page, "/warehouse#items");
  await button(page, "صنف جديد").first().click();
  await fits(page, "warehouse-item-form");
  await send(page, { "الاسم": "صندوق زجاج كبير جدًا للتخزين الطويل", "الكود (SKU)": "GLASS-LONG-CODE-000123", "الكمية": "3" });
  await expect(row(page, "GLASS-LONG-CODE-000123").first()).toBeVisible();
  for (const place of ["overview", "items", "places", "assistant", "autopilot"]) {
    await go(page, `/warehouse#${place}`);
    await expect(page.getByRole("status", { name: "جارٍ التحميل" })).toHaveCount(0);
    await fits(page, `warehouse-${place}`);
  }
  await go(page, "/warehouse#shipments");
  await button(page, "شحنة جديدة").first().click();
  await fits(page, "warehouse-shipment-form");
  await send(page, { "كود الصنف": "GLASS-LONG-CODE-000123", "الكمية": "2" });
  await expect(row(page, "#1").first()).toContainText("مسودة");
  await fits(page, "warehouse-shipments");
});

test("the money", async ({ open }) => {
  const page = await start(open);
  await go(page, "/finance#invoices");
  await button(page, "فاتورة جديدة").first().click();
  await fits(page, "invoice-form");
  await send(page, { "أو اكتب الاسم": "شركة المقاولات والتجهيزات العامة المحدودة", "الوصف": "توريد وتركيب", "سعر الوحدة": "1200", "التاريخ": day(-9), "الاستحقاق": day(-4) });
  await button(row(page, "شركة المقاولات"), "تم الإرسال").click();
  await sure(page, "نعم، أُرسلت");
  await expect(row(page, "شركة المقاولات")).toContainText("متأخرة");
  await api(page, "POST", "/api/app/finance/run", { action: "mark_overdue", input: {} });
  await go(page, "/finance#collections");
  await expect(page.getByRole("heading", { name: "المالية" })).toBeVisible();
  await fits(page, "collections");
  await button(page, "شركة المقاولات والتجهيزات العامة المحدودة").click();
  await expect(button(page, "تسجيل وعد")).toBeVisible();
  await fits(page, "case");
  for (const place of ["ledger", "reports", "assistant", "settings"]) {
    await go(page, `/finance#${place}`);
    await expect(page.getByRole("status", { name: "جارٍ التحميل" })).toHaveCount(0);
    await fits(page, `finance-${place}`);
  }
});

test("a press that the router never finishes still opens the page", async ({ open }) => {
  const page = await start(open);
  await go(page, "/dashboard");
  await page.locator("header button").filter({ has: page.locator("svg.lucide-menu") }).click();
  // The answer for the change of page never comes.
  await page.route(/[?&]_rsc=/, () => undefined);
  await page.getByRole("link", { name: "المالية", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("المالية");
});

// A visit with nothing in the cache is the hard one, so there are several.
for (const visit of [1, 2, 3, 4, 5, 6]) {
  test(`the menu opens every section, visit ${visit}`, async ({ open }) => {
    const page = await start(open);
    for (const name of ["مركز العمليات", "المالية", "الاستهلاك", "الوكيل الذكي"]) {
      await go(page, "/dashboard");
      await page.locator("header button").filter({ has: page.locator("svg.lucide-menu") }).click();
      await page.getByRole("link", { name, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
    }
  });
}
