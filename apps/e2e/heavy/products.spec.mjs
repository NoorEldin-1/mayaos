import { button, csv, dialog, expect, field, fill, go, needs, panel, remove, row, search, submit, test, toast } from "./kit.mjs";

const cells = (page, product) => panel(page, "On hand").locator("tbody tr").filter({ hasText: product }).locator("td");
const total = async (page, product, n) => {
  await go(page, "/products#stock");
  await expect(cells(page, product).last()).toHaveText(n);
};

test("catalog: add, refuse, edit, margin, hide, filter, export, delete", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products");
  await expect(page.getByText("Nothing in the catalog yet.")).toBeVisible();
  await page.getByRole("tab", { name: "Stock" }).click();
  await expect(page.getByText("Add a product in the catalog first")).toBeVisible();
  await page.getByRole("tab", { name: "Catalog" }).click();
  await button(page, "Add a product").first().click();
  await needs(page, "Name");
  await submit(page, { Name: "Beans", "Code (SKU)": "B-1", Price: "90", Cost: "60", "Warn when stock reaches": "5", Description: "Fresh" });
  await expect(row(page, "Beans")).toContainText("EGP 90");
  await button(page, "Beans").click();
  await submit(page, { Price: "100" });
  await expect(row(page, "Beans")).toContainText("40%");
  await expect(row(page, "Beans")).toContainText("0 · low");
  for (const [name, more] of [["Training", { Type: "Service", Price: "500" }], ["Old mug", { Price: "10", "Offered for sale": false }], ["Mistake", { Price: "1" }]]) {
    await button(page, "Add a product").click();
    await submit(page, { Name: name, ...more });
    await expect(row(page, name)).toBeVisible();
  }
  await expect(row(page, "Old mug")).toContainText("Hidden");
  await expect(row(page, "Training")).toContainText("Service");
  await search(page, "b-1");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await search(page, "");
  await page.getByRole("combobox", { name: "Type" }).selectOption({ label: "Service" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Type" }).selectOption("");
  await remove(page, "Delete Mistake");
  await expect(row(page, "Mistake")).toHaveCount(0);
  expect((await csv(page)).split("\r\n")).toHaveLength(4);
});

test("stock: in, out, corrections, two warehouses", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#stock");
  await expect(page.getByText("Nothing moved yet.")).toBeVisible();
  const move = async (values, options) => {
    await button(page, "Stock in or out").click();
    await submit(page, values, options);
  };
  await move({ Product: "Beans", Quantity: "10", Note: "First delivery" });
  await expect(cells(page, "Beans").last()).toHaveText("10");
  await expect(panel(page, "Last moves")).toContainText("Purchase (in)");
  // The first move made a warehouse by itself.
  await expect(row(page, "Main").first()).toBeVisible();
  await expect(button(page, "Delete Main")).toHaveCount(0);
  await move({ Product: "Beans", Reason: "Damage (out)", Quantity: "2" });
  await expect(cells(page, "Beans").last()).toHaveText("8");
  await expect(panel(page, "Last moves")).toContainText("−2");
  await move({ Product: "Beans", Reason: "Count correction (+ or −)", Quantity: "-1" });
  await expect(cells(page, "Beans").last()).toHaveText("7");
  page.allowed.add(422);
  await button(page, "Stock in or out").click();
  await submit(page, { Product: "Beans", Reason: "Damage (out)", Quantity: "100" }, { error: "Only 7 in this warehouse." });
  await submit(page, { Reason: "Purchase (in)", Quantity: "0" }, { error: "cannot be zero" });
  await button(dialog(page), "Cancel").click();

  await button(page, "Add a warehouse").first().click();
  await submit(page, { Name: "Branch", Place: "Alexandria" });
  await expect(panel(page, "On hand").getByRole("columnheader", { name: "Branch" })).toBeVisible();
  await button(page, "Branch").click();
  await submit(page, { Place: "Giza" });
  await expect(panel(page, "Warehouses")).toContainText("Giza");
  await move({ Product: "Beans", Warehouse: "Branch", Reason: "Return (in)", Quantity: "3" });
  await expect(cells(page, "Beans")).toHaveText(["7", "3", "10"]);
  await button(page, "Add a warehouse").first().click();
  await submit(page, { Name: "Never used" });
  await remove(page, "Delete Never used");
  await expect(panel(page, "On hand").getByRole("columnheader", { name: "Never used" })).toHaveCount(0);
});

test("orders: lines, prices, confirm, cancel, deliver, and the stock after each", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: "Cafe Nile" });
  await go(page, "/products#orders");
  await expect(page.getByText("No orders yet.")).toBeVisible();
  await button(page, "New order").first().click();
  const d = dialog(page);
  await expect(field(d, "Product").first().locator("option", { hasText: "Beans" })).toHaveCount(1);
  await expect(field(d, "Product").first().locator("option", { hasText: "Old mug" })).toHaveCount(0);
  await field(d, "Product").first().selectOption({ label: "Beans" });
  await expect(field(d, "Unit price").first()).toHaveValue("100");
  await field(d, "Quantity").first().fill("2");
  await button(d, "Add a line").click();
  await field(d, "Product").nth(1).selectOption({ label: "Training" });
  await field(d, "Unit price").nth(1).fill("450");
  await button(d, "Add a line").click();
  await button(d, "Remove line").nth(2).click();
  await submit(page, { Customer: "Cafe Nile", Warehouse: "Main", Notes: "Morning please" });
  await expect(row(page, "#1")).toContainText("EGP 650");
  await expect(row(page, "#1")).toContainText("2 × Beans، 1 × Training");
  await button(page, "#1").click();
  await expect(field(dialog(page), "Notes")).toHaveValue("Morning please");
  await field(dialog(page), "Quantity").first().fill("3");
  await submit(page);
  await expect(row(page, "#1")).toContainText("EGP 750");
  await button(row(page, "#1"), "Confirm").click();
  await expect(row(page, "#1")).toContainText("Confirmed");
  // A confirmed order can no longer be changed or deleted.
  await expect(button(page, "Delete #1")).toHaveCount(0);
  await total(page, "Beans", "7");
  await go(page, "/products#orders");
  await button(row(page, "#1"), "Cancel").click();
  await expect(row(page, "#1")).toContainText("Cancelled");
  await total(page, "Beans", "10");

  await go(page, "/products#orders");
  for (const quantity of ["50", "6"]) {
    await button(page, "New order").click();
    await field(dialog(page), "Product").selectOption({ label: "Beans" });
    await submit(page, { Customer: "Cafe Nile", Quantity: quantity });
  }
  page.allowed.add(422);
  await button(row(page, "#2"), "Confirm").click();
  await toast(page, "Not enough stock of Beans: 7 left, 50 ordered.");
  await expect(row(page, "#2")).toContainText("Draft");
  await remove(page, "Delete #2");
  await button(row(page, "#3"), "Confirm").click();
  await button(row(page, "#3"), "Delivered").click();
  await expect(button(row(page, "#3"), "Cancel")).toHaveCount(0);
  await total(page, "Beans", "Low4");
  await go(page, "/products#orders");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Delivered" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await search(page, "3");
  await expect(row(page, "#3")).toBeVisible();
});

test("an order becomes one invoice, however often it is asked for", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/products#orders");
  await button(row(page, "#3"), "Make invoice").click();
  await page.waitForURL("**/finance#invoices");
  await expect(row(page, "Cafe Nile")).toContainText("Draft");
  // 6 × 100 and 14% tax
  await expect(row(page, "Cafe Nile")).toContainText("EGP 684");
  await go(page, "/products#orders");
  await button(row(page, "#3"), "Open invoice").click();
  await page.waitForURL("**/finance#invoices");
  await expect(row(page, "Cafe Nile")).toHaveCount(1);
});

test("low stock tells the admins", async ({ open }) => {
  const page = await open("stock");
  await go(page, "/operations-hub");
  await expect(page.getByRole("link", { name: /Products low in stock/ })).toContainText("1");
  await page.getByRole("link", { name: /Products low in stock/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Products & Services");
});

test("an ordinary member sells but does not change the catalog", async ({ open }) => {
  const page = await open("stock-staff");
  await go(page, "/products");
  await expect(row(page, "Beans")).toBeVisible();
  await expect(button(page, "Add a product")).toHaveCount(0);
  await expect(button(page, "Delete Beans")).toHaveCount(0);
  await page.getByRole("tab", { name: "Stock" }).click();
  await expect(panel(page, "On hand")).toBeVisible();
  await expect(button(page, "Stock in or out")).toHaveCount(0);
  await page.getByRole("tab", { name: "Orders" }).click();
  await button(page, "New order").click();
  await field(dialog(page), "Product").selectOption({ label: "Training" });
  await submit(page, { Quantity: "1" });
  await button(row(page, "#4"), "Confirm").click();
  await expect(row(page, "#4")).toContainText("Confirmed");
  await expect(button(row(page, "#4"), "Make invoice")).toHaveCount(0);
});
