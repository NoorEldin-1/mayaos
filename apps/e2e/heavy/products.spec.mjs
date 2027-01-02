import { button, choose, csv, day, dialog, expect, field, fill, go, kpi, needs, panel, PHONE, put, remove, row, search, so, submit, test, toast } from "./kit.mjs";

const cells = (page, product) => panel(page, "On hand").locator("tbody tr").filter({ hasText: product }).locator("td");
const total = async (page, product, n) => {
  await go(page, "/products#stock");
  await expect(cells(page, product).last()).toHaveText(n);
};

const moves = (page) => page.getByRole("region", { name: "Stock moves" });
const erase = async (page, name) => {
  await choose(page, name, "Delete");
  await button(dialog(page), "Delete").click();
};
const submitLabels = async (page, count) => {
  await field(dialog(page), "Parcels").fill(String(count));
  await button(dialog(page), "Make labels").click();
  await expect(dialog(page).locator("#labels .label")).toHaveCount(count);
};
const tab = (page, name) => page.getByRole("tab", { name, exact: true }).click();

test("catalog: add, refuse, edit, margin, hide, filter, export, delete", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products");
  await expect(page.getByText("Nothing in the catalog yet.")).toBeVisible();
  await tab(page, "Stock");
  await expect(page.getByText("Add a product first")).toBeVisible();
  await tab(page, "Products");
  await button(page, "Add a product").first().click();
  await needs(page, "Name");
  await expect(dialog(page)).toContainText("Name is required.");
  await submit(page, { Name: "Beans", "Code (SKU)": "B-1", Price: "90", Cost: "60", "Warn when stock reaches": "5", Description: "Fresh" });
  await expect(row(page, "Beans")).toContainText("EGP 90");
  await button(page, "Beans").click();
  await submit(page, { Price: "100" });
  await expect(row(page, "Beans")).toContainText("40% margin");
  await expect(row(page, "Beans")).toContainText("Out of stock");
  for (const [name, more] of [["Old mug", { Price: "10", Status: "Inactive" }], ["Mistake", { Price: "1" }], ["Guide", { Type: "Digital: a file, a course, a license", Price: "30", Copies: "Limited", "How many copies": "5" }]]) {
    await button(page, "Add a product").click();
    await submit(page, { ...(more.Type ? { Type: more.Type } : {}), Name: name, ...more });
    await expect(row(page, name)).toBeVisible();
  }
  await expect(row(page, "Old mug")).toContainText("Inactive");
  await expect(row(page, "Guide")).toContainText("0 / 5");
  await expect(row(page, "Guide")).toContainText("DGT-");
  await expect(kpi(page, "Products")).toContainText("3 physical, 1 digital");

  // A code belongs to one product.
  page.allowed.add(422);
  await button(page, "Add a product").click();
  await fill(dialog(page), { Name: "Copycat", "Code (SKU)": "b-1" });
  await expect(dialog(page)).toContainText("Another product already has this code.");
  // What was typed is not lost by one key.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toContainText("Leave without saving");
  await button(dialog(page), "Keep editing").click();
  await expect(field(dialog(page), "Name")).toHaveValue("Copycat");
  await page.keyboard.press("Escape");
  await button(dialog(page), "Discard").click();
  await expect(dialog(page)).toBeHidden();

  await search(page, "b-1");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await search(page, "");
  await button(page, "Filters").click();
  await field(page, "Type").selectOption({ label: "Digital" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await button(page, "Remove filter Type").click();
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await field(page, "Sort by").selectOption({ label: "Price" });
  await expect(page.locator("tbody tr").first()).toContainText("Beans");
  await button(page, "Largest first").click();
  await expect(page.locator("tbody tr").first()).toContainText("Mistake");
  await erase(page, "Mistake");
  await expect(row(page, "Mistake")).toHaveCount(0);
  const lines = (await csv(page)).split("\r\n");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toContain('"sku","name","kind","categoryPath"');

  await field(page, "Select Beans").first().check();
  await field(page, "Select Guide").first().check();
  await expect(page.getByRole("region", { name: "Selected rows" })).toContainText("2 selected");
  await button(page, "Set inactive").click();
  await toast(page, "2 updated.");
  await expect(row(page, "Guide")).toContainText("Inactive");
  for (const name of ["Beans", "Guide"]) {
    await choose(page, name, "Set active");
    await expect(row(page, name)).not.toContainText("Inactive");
  }
});

test("services: each type asks its own questions", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#services");
  await expect(page.getByText("No services yet.")).toBeVisible();
  await button(page, "Add a service").first().click();
  await expect(field(dialog(page), "Minutes")).toHaveValue("60");
  await submit(page, { "Kind of service": "Online, by task: a job you deliver", Name: "Training", Price: "500" }, { error: "Kind of work is required." });
  await expect(field(dialog(page), "Minutes")).toHaveCount(0);
  await submit(page, { "Kind of work": "Coaching" });
  await expect(row(page, "Training")).toContainText("Coaching");
  await button(page, "Add a service").click();
  await submit(page, { Name: "Call", "Kind of service": "Online, by time: a call or a session", Minutes: "45", Price: "80" });
  await expect(row(page, "Call")).toContainText("45 min");
  await button(page, "Call").click();
  await submit(page, { "Kind of service": "In person, at the customer", "Ask the customer for the address": true });
  await expect(row(page, "Call")).toContainText("At the customer");
  await expect(kpi(page, "In person")).toContainText("1");
  await erase(page, "Call");
  await expect(row(page, "Call")).toHaveCount(0);
  expect((await csv(page)).split("\r\n")).toHaveLength(2);
});

test("stock: in, out, corrections, two warehouses", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#stock");
  await expect(moves(page)).toContainText("Nothing moved yet.");
  const move = async (values, options) => {
    await button(page, "Stock in or out").click();
    await submit(page, values, options);
  };
  await move({ Product: "Beans", Quantity: "10", Note: "First delivery" });
  await expect(cells(page, "Beans").last()).toHaveText("10");
  await expect(moves(page)).toContainText("Purchase (in)");
  await move({ Product: "Beans", Reason: "Damage (out)", Quantity: "2" });
  await expect(cells(page, "Beans").last()).toHaveText("8");
  await expect(moves(page)).toContainText("−2");
  await move({ Product: "Beans", Reason: "Count correction (+ or −)", Quantity: "-1" });
  await expect(cells(page, "Beans").last()).toHaveText("7");
  page.allowed.add(422);
  await button(page, "Stock in or out").click();
  await submit(page, { Product: "Beans", Reason: "Damage (out)", Quantity: "100" }, { error: "Only 7 in this warehouse." });
  await submit(page, { Reason: "Purchase (in)", Quantity: "0" }, { error: "cannot be zero" });
  await button(dialog(page), "Cancel").click();
  await button(dialog(page), "Discard").click();

  // The first move made a warehouse by itself, and it cannot go while goods lie in it.
  await tab(page, "Warehouses");
  await expect(row(page, "Main")).toContainText("WH1");
  await erase(page, "Main");
  await expect(dialog(page)).toContainText("1 products are kept here.");
  await button(dialog(page), "View stock").click();
  await expect(row(page, "Beans")).toContainText("WH1-A1");
  await tab(page, "Moves");
  await expect(row(page, "First delivery")).toContainText("+10");
  await button(page, "Back").click();
  await button(page, "Add a warehouse").click();
  await submit(page, { Name: "Branch", Code: "br", Address: "Alexandria" });
  await expect(row(page, "Branch")).toContainText("BR");
  await choose(page, "Branch", "Edit");
  await submit(page, { Address: "Giza" });
  await expect(row(page, "Branch")).toContainText("Giza");
  await button(page, "Add a warehouse").click();
  await submit(page, { Name: "Never used", Code: "BR" }, { error: "Another warehouse has this code." });
  await submit(page, { Code: "NEW" });
  await erase(page, "Never used");
  await expect(row(page, "Never used")).toHaveCount(0);

  await tab(page, "Stock");
  await move({ Product: "Beans", Warehouse: "Branch", Reason: "Return (in)", Quantity: "3" });
  await expect(cells(page, "Beans")).toHaveText(["7", "3", "10"]);
  await expect(panel(page, "On hand").getByRole("columnheader", { name: "Never used" })).toHaveCount(0);
});

test("one product: a place, the quantity, a move to another place", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products");
  await button(page, "Add a product").first().click();
  await submit(page, { Name: "Cup", Price: "40", Stock: "5", "Warn when stock reaches": "2" }, { error: "Choose a warehouse." });
  // The only bin of a warehouse is chosen with it.
  await submit(page, { Warehouse: "WH1 · Main" });
  await expect(row(page, "Cup")).toContainText("In stock");
  await choose(page, "Cup", "Adjust quantity");
  const d = dialog(page);
  await d.getByRole("radio", { name: "Damaged" }).check();
  await field(d, "Quantity").fill("6");
  await expect(d).toContainText("Only 5 in stock.");
  await expect(button(d, "Save")).toBeDisabled();
  await field(d, "Quantity").fill("3");
  await expect(d).toContainText("at or below the minimum of 2");
  await button(d, "Save").click();
  await toast(page, "Stock updated.");
  await expect(row(page, "Cup")).toContainText("Low stock");
  await choose(page, "Cup", "Move");
  await expect(button(d, "Move")).toBeDisabled();
  await field(d, "Warehouse").selectOption({ label: "BR · Branch" });
  await expect(d).toContainText("BR · BR-A1");
  await button(d, "Move").click();
  await toast(page, "Moved.");
  await go(page, "/products#stock");
  await expect(cells(page, "Cup").nth(1)).toHaveText("2");
  await go(page, "/products");
  await erase(page, "Cup");
  await expect(row(page, "Cup")).toHaveCount(0);
});

test("variations: options, a preview, one price for all, and one of them in an order", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products");
  await button(page, "Add a product").first().click();
  await submit(page, { Name: "Shirt", "Code (SKU)": "SH", Price: "200", Warehouse: "WH1 · Main" });
  await choose(page, "Shirt", "Variations");
  await button(page, "Add a variation option").click();
  const d = dialog(page);
  await fill(d, { "Name in English": "Size", "Choice in English 1": "Small" });
  await button(d, "Add a choice").click();
  await submit(page, { "Choice in English 2": "Large" });
  const sizes = page.getByRole("group", { name: "Size" });
  await button(sizes, "Small").click();
  await expect(page.getByText("1 new of 1 combinations")).toBeVisible();
  await button(sizes, "Large").click();
  await expect(page.getByText("2 new of 2 combinations")).toBeVisible();
  await fill(page, { "Opening quantity of each": "3" });
  await button(page, "Create 2 variations").click();
  await toast(page, "2 variations created.");
  await expect(row(page, "Large")).toContainText("SH-LARG");
  await expect(row(page, "Large")).toContainText("Same as product");
  await expect(page.getByText("2 variations, 6 pieces")).toBeVisible();
  await button(page, "Large").click();
  await submit(page, { Price: "250" });
  await expect(row(page, "Large")).toContainText("EGP 250");
  await button(page, "Apply to all").click();
  await submit(page, { "Warn when stock reaches": "3" });
  await expect(row(page, "Small")).toContainText("Low stock");
  await expect(row(page, "Large")).toContainText("EGP 250");
  expect(await csv(page)).toContain("SH-SMAL");
  await tab(page, "Options");
  await expect(page.getByText("0 new of 2 combinations")).toBeVisible();
  await button(page, "Back").click();
  await expect(row(page, "Shirt")).toContainText("plus stock across variations");

  // It is sold by one of its forms, not as a whole. The order is not kept.
  await go(page, "/products#orders");
  await button(page, "New order").first().click();
  await put(d, "Shirt");
  await button(d, /^Shirt \(Large\)/).click();
  await expect(field(d, "Unit price")).toHaveValue("250");
  await page.keyboard.press("Escape");
  await button(d, "Discard").click();
  await go(page, "/products");
  await erase(page, "Shirt");
  await expect(row(page, "Shirt")).toHaveCount(0);
});

test("settings: fields, categories, tags, add-ons and invoices", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#settings");
  await button(page, "Hide Barcode").click();
  await expect(button(page, "Show Barcode")).toBeVisible();
  await button(page, "Add a field").click();
  await submit(page, {}, { error: "Write a name in one of the languages." });
  await fill(dialog(page), { "Name in English": "Brand", Type: "Choice", "Choice in English 1": "Acme", "Filter by it": true, "Show it in the table": true });
  await submit(page);
  await expect(page.locator("main li").filter({ hasText: "Brand" })).toContainText("Needs Arabic");
  await tab(page, "Categories");
  await button(page, "Add a category").click();
  await submit(page, { "Name in English": "Drinks" });
  await choose(page, "Drinks", "Add one inside");
  await submit(page, { "Name in English": "Hot" });
  await choose(page, "Drinks", "Delete");
  await expect(dialog(page)).toContainText("Move or delete the categories inside it first.");
  await page.keyboard.press("Escape");
  await tab(page, "Tags");
  for (const name of ["summer", "sumer"]) {
    await button(page, "Add a tag").click();
    await submit(page, { Name: name });
  }
  await choose(page, "sumer", "Merge into…");
  await submit(page, { "Keep this one instead": "summer" });
  await expect(button(page, "Actions for sumer")).toHaveCount(0);
  await tab(page, "Add-ons");
  await button(page, "Add an add-on").click();
  await submit(page, { Name: "Gift wrap", "Usual price": "20", "Ask the customer for a text": true, "What to ask, in English": "Name on the card" });
  await expect(page.locator("main li").filter({ hasText: "Gift wrap" })).toContainText("asks for a text");
  await tab(page, "Invoices");
  await fill(page, { "Make the invoice by itself": "When the order is delivered" });
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await fill(page, { "Make the invoice by itself": "Never: somebody makes it" });
  await button(page, "Save").click();
  await expect(button(page, "Save")).toBeDisabled();

  // All of it on one product.
  await tab(page, "Products");
  await choose(page, "Beans", "Edit");
  const d = dialog(page);
  await expect(field(d, "Barcode")).toHaveCount(0);
  await field(d, "Brand").selectOption({ label: "Acme" });
  await button(d, "Category").click();
  await d.getByRole("searchbox", { name: "Search categories" }).fill("hot");
  await d.getByRole("button", { name: /Drinks › Hot/ }).click();
  await field(d, "Tags").fill("new one");
  await button(d, "Create “new one”").click();
  await expect(button(d, "Remove tag new one")).toBeVisible();
  await submit(page);
  await expect(row(page, "Beans")).toContainText("Drinks › Hot");
  await expect(row(page, "Beans")).toContainText("Acme");
  await button(page, "Filters").click();
  await field(page, "Category").selectOption({ label: "Drinks" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await field(page, "Include subcategories").uncheck();
  await expect(page.getByText("Nothing matches your search.")).toBeVisible();
  await button(page, "Clear all").first().click();
  await choose(page, "Beans", "Add-ons");
  await d.getByRole("checkbox", { name: "Gift wrap", exact: true }).check();
  await field(d, "Price here Gift wrap").fill("0");
  await button(d, "Save").click();
  await toast(page, "Add-ons saved.");
  await tab(page, "Settings");
  await choose(page, "Brand", "Remove");
  await expect(dialog(page)).toContainText("has a value on 1 records");
  await button(dialog(page), "Remove").click();
  await button(page, "Restore Brand").click();
  await expect(button(page, "Hide Brand")).toBeVisible();
  await button(page, "Show Barcode").click();
  await expect(button(page, "Hide Barcode")).toBeVisible();
});

test("the catalog in Arabic on a phone stays inside the screen", async ({ open }) => {
  const page = await open("stock", { lang: "ar", ...PHONE });
  for (const [place, add] of [["#products", "إضافة منتج"], ["#services", "إضافة خدمة"], ["#warehouses", "إضافة مستودع"], ["#settings", "إضافة حقل"]]) {
    await go(page, `/products${place}`);
    await button(page, add).first().click();
    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), place).toBeLessThanOrEqual(360);
    await page.screenshot({ path: `screens/catalog_${place.slice(1)}_form.png` });
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await page.screenshot({ path: `screens/catalog_${place.slice(1)}.png`, fullPage: true });
  }
});

test("orders: what is on one, its prices, a change, a cancel and a refusal", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: "Cafe Nile" });
  await go(page, "/products#orders");
  await expect(page.getByText("No orders yet.")).toBeVisible();
  await button(page, "New order").first().click();
  const d = dialog(page);
  await d.getByRole("searchbox").fill("Old mug");
  await expect(d).toContainText("Nothing matches.");
  await put(d, "Beans");
  await expect(field(d, "Unit price")).toHaveValue("100");
  await field(d, "Quantity").fill("2");
  await put(d, "Training");
  await field(d, "Unit price").nth(1).fill("450");
  await expect(d).toContainText("EGP 741");
  await submit(page, { Customer: "Cafe Nile", "Send from": "WH1 · Main", Notes: "Morning please" });
  await toast(page, `${so(1)} was placed.`);
  await expect(row(page, so(1))).toContainText("EGP 741");
  await expect(row(page, so(1))).toContainText("2× Beans, 1× Training");
  await expect(row(page, so(1))).toContainText("Picking");

  await button(page, so(1)).click();
  await expect(page.getByText("Morning please")).toBeVisible();
  await expect(page.getByText("Not given. It is needed before this can ship.")).toBeVisible();
  await button(page, "Edit").click();
  await field(d, "Quantity").first().fill("3");
  await submit(page, { "Delivery address": "12 Nile St" });
  await expect(panel(page, "Items")).toContainText("EGP 855");
  await expect(page.getByText("12 Nile St")).toBeVisible();
  await tab(page, "History");
  await expect(panel(page, "History")).toContainText("Items changed");
  await page.screenshot({ path: "screens/order.png", fullPage: true });
  await button(page, "Back").click();

  // What waits on an order is not for sale twice, and a cancel gives it back.
  page.allowed.add(422);
  await button(page, "New order").click();
  await d.getByRole("searchbox").fill("Beans");
  await expect(d).toContainText("7 available");
  await d.getByRole("searchbox").fill("");
  await put(d, "Beans");
  await submit(page, { Customer: "Cafe Nile", Quantity: "50" }, { error: "Only 7 of Beans available, but 50 asked for." });
  await submit(page, { Quantity: "6" });
  await expect(row(page, so(2))).toContainText("EGP 684");
  await choose(page, so(1), "Cancel order");
  await submit(page, { Why: "Changed their mind" });
  await expect(row(page, so(1))).toContainText("Cancelled");
  await button(page, so(1)).click();
  await expect(page.getByText("Cancelled: Changed their mind")).toBeVisible();
  await expect(button(page, "Edit")).toHaveCount(0);
  await button(page, "Back").click();
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Cancelled" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await search(page, so(2).toLowerCase());
  await expect(page.locator("tbody tr")).toHaveCount(1);
  // Nothing left the shelf yet.
  await total(page, "Beans", "10");
});

test("the floor: pick, label, scan, ship and deliver", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#procedures");
  const queue = (name) => page.getByRole("region", { name, exact: true });
  const no = so(2);
  await expect(queue("Picking")).toContainText("Cafe Nile");
  await button(page, `Take ${no}`).click();
  await button(page, `Picking list ${no}`).click();
  await expect(dialog(page).locator("#picking-list")).toContainText("WH1-A1");
  await button(dialog(page), "Close").last().click();
  await button(page, `Labels ${no}`).click();
  await submitLabels(page, 2);
  const codes = await dialog(page).locator("#labels .code").allTextContents();
  await page.screenshot({ path: "screens/labels.png" });
  await button(dialog(page), "Close").last().click();

  const scan = async (code, said) => {
    await page.getByLabel("Label code or order number").fill(code);
    await page.keyboard.press("Enter");
    await toast(page, said);
  };
  page.allowed.add(422);
  await scan("NOSUCHLABEL9", "This label does not belong to any order here.");
  await scan(no, `${no}: Being packed.`);
  await button(page, `Take ${no}`).click();
  await expect(button(page, `Packed ${no}`)).toBeVisible();
  await scan(codes[0], "parcel 1, 1 of 2");
  await expect(queue("Packing")).toContainText("1 of 2 scanned");
  await scan(codes[0], "already scanned");
  await scan(codes[1], `${no}: Packed.`);
  for (const done of ["Shipped", "Delivered"]) {
    await button(page, `Take ${no}`).click();
    await button(page, `${done} ${no}`).click();
  }
  await expect(kpi(page, "Delivered today")).toContainText("1");
  await expect(queue("Delivery")).toContainText("Nothing waits here.");

  // Only those who were chosen see a stage, the admin too.
  const choose = async (on) => {
    await button(page, "Who works at each stage").click();
    await dialog(page).getByRole("group", { name: "Member stock" }).getByLabel("Packing").setChecked(on);
    await button(dialog(page), "Save").click();
    await expect(dialog(page)).toBeHidden();
  };
  await choose(true);
  await expect(page.getByText("No stage was given to you.")).toBeVisible();
  await choose(false);
  await expect(queue("Picking")).toBeVisible();
  await total(page, "Beans", "Low4");
});

test("an order becomes one invoice, and is paid", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#orders");
  await button(page, so(2)).click();
  await button(page, "Invoice this order").click();
  await dialog(page).getByLabel(/^Mark it as sent now/).check();
  await button(dialog(page), "Create invoice").click();
  await toast(page, `#1 created for ${so(2)}.`);
  await expect(button(page, "Invoice this order")).toHaveCount(0);
  await button(page, "Record payment").click();
  await submit(page, { Payment: "Partly paid", "Received so far": "184" });
  await expect(panel(page, "Items")).toContainText("Still owed");
  await expect(panel(page, "Items")).toContainText("EGP 500");
  await button(page, "Record payment").click();
  await submit(page, { Payment: "Paid" });
  await page.getByRole("link", { name: "Open in Finance" }).click();
  await page.waitForURL("**/finance#invoices");
  // 6 × 100 and 14% tax
  await expect(page.locator("#invoice")).toContainText("EGP 684");
  await expect(page.locator("#invoice")).toContainText("Paid");
  await page.locator("#invoice").getByRole("link", { name: so(2) }).click();
  await page.waitForURL("**/products**");
  await expect(panel(page, "Items")).toContainText("6 × EGP 100");
  await go(page, "/finance#invoices");
  await expect(row(page, "Cafe Nile")).toHaveCount(1);
});

test("low stock tells the admins", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Products low in stock/ })).toContainText("1");
  await page.getByRole("link", { name: /Products low in stock/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Products & Services");
});

test("an ordinary member sells and files, but does not change how the catalog is built", async ({ open }) => {
  const page = await open("stock-staff");
  await go(page, "/products");
  await expect(row(page, "Beans")).toBeVisible();
  // They keep the catalog up to date; how it is built is for the admins.
  await button(page, "Add a product").first().click();
  await submit(page, { Name: "Spoon", Price: "5", Warehouse: "WH1 · Main" });
  await erase(page, "Spoon");
  await expect(row(page, "Spoon")).toHaveCount(0);
  await expect(button(page, "More actions")).toHaveCount(0);
  await tab(page, "Settings");
  await expect(page.getByText("Only admins of this workspace can change how the catalog is built.")).toBeVisible();
  await tab(page, "Stock");
  await expect(panel(page, "On hand")).toBeVisible();
  await expect(button(page, "Stock in or out")).toHaveCount(0);
  await tab(page, "Orders");
  await button(page, "New order").click();
  await put(dialog(page), "Training");
  await submit(page, { Customer: "+ New customer", "Customer name": "Walk-in Wael" });
  await expect(row(page, so(3))).toContainText("Requested");
  // Work has a person and a time instead of a shelf.
  await tab(page, "Fulfilment");
  await expect(button(page, "Who works at each stage")).toHaveCount(0);
  await field(page, "Time of Training").fill(`${day(1)}T10:00`);
  await button(page, "Save the time of Training").click();
  await field(page, "Assigned to Training").selectOption({ label: "Member stock" });
  for (const step of ["Start", "Complete"]) await button(page, `${step} Training ${so(3)}`).click();
  await expect(panel(page, "Service jobs")).toHaveCount(0);
  await tab(page, "Orders");
  await expect(row(page, so(3))).toContainText("Completed");
  // They may bill what they sold; the books themselves stay with the admins.
  await button(page, so(3)).click();
  await expect(button(page, "Invoice this order")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in Finance" })).toHaveCount(0);
});
