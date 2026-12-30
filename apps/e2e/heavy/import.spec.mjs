import { button, choose, csv, csvFile, dialog, expect, field, go, kpi, PHONE, row, search, test } from "./kit.mjs";

const start = async (page, text, name, label = "Import a CSV") => {
  await button(page, label).click();
  await dialog(page).locator('input[type="file"]').setInputFiles(csvFile(text, name));
};
const column = (page, name) => dialog(page).locator(`li[data-column="${name}"]`);
const pick = (page, name) => column(page, name).getByRole("combobox").first();
const plan = (page, name) => dialog(page).getByRole("list", { name: /^(Rows of the file|صفوف الملف)$/ }).locator("li").filter({ hasText: name });
const file = async (page, press) => {
  const [saved] = await Promise.all([page.waitForEvent("download"), press()]);
  const chunks = [];
  for await (const c of await saved.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
};

const GOODS = [
  "Item name,Selling price,QTY,Section,Labels,Internal,Shade",
  'Oak chair,1455$,5,Furniture - Seating,"sale,new-arrival",x,dark',
  "Oak desk,900,2,Furniture - Tables,sale,y,light",
  "Lamp,cheap,1,Lights - Desk,sale,z,light",
].join("\n");

test("a file of products: match, check, put right, bring in, and remember", async ({ open }) => {
  const page = await open("sheet");
  await go(page, "/products");
  await button(page, "Import a CSV").click();
  await expect(dialog(page)).toContainText("Nothing is saved until you confirm.");
  expect(await file(page, () => button(dialog(page), "Download a template").click())).toContain('"sku","name","kind"');
  await dialog(page).locator('input[type="file"]').setInputFiles(csvFile("", "empty.csv"));
  await expect(dialog(page).getByRole("alert")).toContainText("There are no rows in this file.");
  await dialog(page).locator('input[type="file"]').setInputFiles({ name: "list.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("PK") });
  await expect(dialog(page).getByRole("alert")).toContainText("Save this sheet as CSV first");
  await dialog(page).locator('input[type="file"]').setInputFiles(csvFile(GOODS, "goods.csv"));

  await expect(dialog(page)).toContainText("goods.csv");
  await expect(dialog(page)).toContainText("3 rows");
  await expect(pick(page, "Item name")).toHaveValue("name");
  await expect(column(page, "Item name")).toContainText("Matched by name");
  await expect(pick(page, "Selling price")).toHaveValue("price");
  await expect(pick(page, "QTY")).toHaveValue("balance");
  await expect(column(page, "Internal")).toContainText("Not matched");
  await pick(page, "Item name").selectOption("");
  await expect(dialog(page)).toContainText("Still needed: Name");
  await expect(button(dialog(page), "Check the file")).toBeDisabled();
  await pick(page, "Item name").selectOption("name");
  await expect(column(page, "Item name")).toContainText("Chosen by you");
  await pick(page, "Section").selectOption("categoryPath");
  await expect(column(page, "Section")).toContainText("Furniture › Seating");
  await pick(page, "Labels").selectOption("tags");
  await expect(column(page, "Labels")).toContainText("sale · new-arrival");
  await pick(page, "Internal").selectOption("tags");
  await expect(dialog(page).getByRole("alert")).toContainText("Several columns have the same field: Tags");
  await pick(page, "Internal").selectOption("");

  // A column the workspace has no field for gets one, without losing the file.
  await pick(page, "Shade").selectOption({ label: "+ Create a new field…" });
  await expect(field(dialog(page), "Name in English")).toHaveValue("Shade");
  await button(dialog(page), "Save").click();
  await expect(pick(page, "Shade")).toHaveValue("shade");

  // The file is not thrown away by one key.
  await page.keyboard.press("Escape");
  await button(dialog(page), "Keep editing").click();

  await button(dialog(page), "Check the file").click();
  await expect(dialog(page)).toContainText("These will be created too");
  await expect(dialog(page)).toContainText("Furniture › Seating · Furniture › Tables");
  await expect(plan(page, "Lamp")).toContainText("The price must be a number of zero or more.");
  await expect(plan(page, "Lamp")).toContainText("cheap");
  // Then no row is left, and the server says so.
  page.allowed.add(422);
  await button(dialog(page), "Do not create these, show me the rows instead").click();
  await expect(dialog(page).getByRole("alert")).toContainText("No row of this file can be imported.");
});

test("a file of products goes in, and the rows to fix come back", async ({ open }) => {
  const page = await open("sheet");
  await go(page, "/products");
  page.allowed.add(422);
  await start(page, GOODS, "goods.csv");
  await pick(page, "Section").selectOption("categoryPath");
  await pick(page, "Labels").selectOption("tags");
  await button(dialog(page), "Check the file").click();
  // Nobody agreed to the new words: then each row says what it is missing.
  await button(dialog(page), "Do not create these, show me the rows instead").click();
  await expect(dialog(page).getByRole("alert")).toContainText("No row of this file can be imported.");
  await expect(plan(page, "Oak chair")).toContainText("There is no such category.");
  await button(dialog(page), "Create what is missing for me: categories, tags, choices and add-ons").click();
  await expect(button(dialog(page), "Import 2 rows")).toBeEnabled();
  await button(dialog(page), "Import 2 rows").click();
  await expect(dialog(page)).toContainText("2 added, 0 updated, 1 skipped.");
  const wrong = await file(page, () => button(dialog(page), "Download the 1 rows to fix").click());
  expect(wrong).toContain('"import_error"');
  expect(wrong).toContain('"Lamp","cheap"');
  await button(dialog(page), "Close").last().click();
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, "Oak chair")).toContainText("EGP 1,455");
  await expect(row(page, "Oak chair")).toContainText("5");

  // The same file with that row put right: the columns are remembered, and the note about the error is not one of them.
  await start(page, wrong.replace("cheap", "300"), "fixed.csv");
  await expect(column(page, "Section")).toContainText("From your last import");
  await expect(pick(page, "Section")).toHaveValue("categoryPath");
  await expect(column(page, "import_error")).toHaveCount(0);
  await expect(column(page, "Internal")).toContainText("You left this column out last time.");
  await button(column(page, "Section"), "Forget Section").click();
  await expect(column(page, "Section")).not.toContainText("From your last import");
  await pick(page, "Section").selectOption("categoryPath");
  await button(dialog(page), "Check the file").click();
  await button(dialog(page), "Import 1 rows").click();
  await expect(dialog(page)).toContainText("1 added, 0 updated, 0 skipped.");
  await button(dialog(page), "Close").last().click();

  // Our own export comes back as it is, and changes what it says.
  const saved = await csv(page);
  await start(page, saved.replace('"900"', '"950"'), "export.csv");
  await expect(dialog(page)).not.toContainText("to check");
  await button(dialog(page), "Check the file").click();
  await expect(dialog(page)).toContainText("A row whose code you already have updates that product.");
  await button(dialog(page), "Import 3 rows").click();
  await expect(dialog(page)).toContainText("0 added, 3 updated, 0 skipped.");
  await button(dialog(page), "Close").last().click();
  await expect(row(page, "Oak desk")).toContainText("EGP 950");
  await expect(row(page, "Oak desk")).toContainText("2");
});

test("services on a phone, in Arabic", async ({ open }) => {
  const page = await open("sheet", { lang: "ar", ...PHONE });
  await go(page, "/products#services");
  await start(page, "اسم الخدمة,السعر,النوع,المدة\nاستشارة,٥٠٠,time,45\nزيارة,300,غريب,\n", "services.csv", "استيراد CSV");
  await expect(pick(page, "اسم الخدمة")).toHaveValue("name");
  await expect(pick(page, "السعر")).toHaveValue("price");
  await expect(pick(page, "النوع")).toHaveValue("type");
  await expect(pick(page, "المدة")).toHaveValue("durationMin");
  await page.screenshot({ path: "test-results/import-map-ar.png" });
  await button(dialog(page), "مراجعة الملف").click();
  await expect(plan(page, "زيارة")).toContainText("هذا ليس نوع خدمة معروفًا.");
  await page.screenshot({ path: "test-results/import-check-ar.png" });
  // Nothing is wider than the phone.
  expect(await dialog(page).evaluate((d) => [...d.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().width > 0 && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1) && !e.closest(".sr-only")).length)).toBe(0);
  await button(dialog(page), "استيراد 1 صف").click();
  await expect(dialog(page)).toContainText("أُضيف 1");
  await button(dialog(page), "إغلاق").click();
  await expect(row(page, "استشارة")).toContainText("45 دقيقة");
});

test("leads: skip who is here, score the new ones, start nothing", async ({ open }) => {
  const page = await open("sheet");
  await go(page, "/sales#leads");
  await start(page, "Client,Mobile,Company,Lead source,Budget\nNadia Fouad,01001112223,Lotus,referral,5000\nTarek Hosny,01009998887,Palm,website,\n", "fair.csv");
  await expect(pick(page, "Mobile")).toHaveValue("phone");
  await pick(page, "Client").selectOption("name");
  await expect(dialog(page)).toContainText("An import starts no automations");
  await field(dialog(page), "Score the new ones with AI").click();
  await button(dialog(page), "Check the file").click();
  await button(dialog(page), "Import 2 rows").click();
  await expect(dialog(page)).toContainText("The AI scored 2 of 2.");
  await button(dialog(page), "Close").last().click();
  await expect(row(page, "Nadia Fouad")).toContainText("85");
  // Again: both are known now.
  await start(page, "name,phone\nNadia Fouad,+20 100 111 2223\n", "again.csv");
  await button(dialog(page), "Check the file").click();
  await expect(dialog(page)).toContainText("Everybody in this file is already here.");
  await expect(button(dialog(page), "Import 0 rows")).toBeDisabled();
});
