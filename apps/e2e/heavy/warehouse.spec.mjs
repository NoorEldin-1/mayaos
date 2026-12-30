// A day in the warehouse: goods in and out, places, shipments, what the autopilot buys, and what the AI says.
import { api, button, choose, day, depot, dialog, expect, field, go, kpi, panel, row, shownDay, submit, test, toast } from "./kit.mjs";

const shut = (page) => button(dialog(page), "Close").last().click();
const stock = async (page, sku) => (await depot(page, "inventory_list", { search: sku })).items[0].quantity;

test.describe.configure({ mode: "serial" });

test("items: new, in, out, corrected and set aside", async ({ open }) => {
  const page = await open("depot");
  await go(page, "/warehouse");
  await expect(page.getByText("Nothing is kept here yet.")).toBeVisible();
  await button(page, "New item").click();
  await submit(page, { Name: "Beans", "Code (SKU)": "BN1", Quantity: "20", "Unit cost": "50", "Buy again at": "5", "How many to buy": "30", "Expires on": day(1) });
  await expect(kpi(page, "Pieces in stock")).toContainText("20");
  await expect(kpi(page, "Value of the stock")).toContainText("1,000");
  await page.screenshot({ path: "screens/warehouse_overview.png", fullPage: true });
  await go(page, "/warehouse#items");
  await expect(row(page, "BN1")).toContainText(shownDay(1));
  await choose(page, "Beans", "Receive");
  await submit(page, { Quantity: "5", Note: "Late box" });
  await toast(page, "5 came in, 25 in stock.");
  page.allowed.add(422);
  await choose(page, "Beans", "Send out");
  await submit(page, { Quantity: "0" }, { error: "Enter how many." });
  await submit(page, { Quantity: "22" });
  await toast(page, "22 went out, 3 left.");
  await expect(row(page, "BN1")).toContainText("Low stock");
  await go(page, "/warehouse");
  await expect(panel(page, "Needs restocking")).toContainText("3 left of 5");
  await go(page, "/warehouse#items");
  await choose(page, "Beans", "Edit");
  await submit(page, { Quantity: "40", "Why it changed": "Recount" });
  await expect(row(page, "BN1")).toContainText("40");
  await expect(row(page, "BN1")).toContainText("In stock");
  await button(page, "Check expiry").click();
  await expect(dialog(page)).toContainText("Within 2 days");
  await shut(page);
  await choose(page, "Beans", "Set aside");
  await expect(row(page, "BN1")).toContainText("Set aside");
  await choose(page, "Beans", "Put back");
  await expect(row(page, "BN1")).toContainText("In stock");
  await button(page, "New item").click();
  await submit(page, { Name: "Other", "Code (SKU)": "bn1" }, { error: "Another item has this code." });
});

test("places: a warehouse, a zone, a bin, and goods moved there", async ({ open }) => {
  const page = await open("depot");
  page.allowed.add(422);
  await go(page, "/warehouse#places");
  await button(page, "New warehouse").click();
  await submit(page, { Name: "Branch", Code: "br", Capacity: "100" });
  await button(page, "Add a zone to Branch").click();
  await submit(page, { Name: "Cold room", "Used for": "Picking" });
  const cold = page.getByRole("region", { name: "Cold room" });
  await expect(cold).toContainText("No bins yet.");
  await button(page, "Add a bin to Cold room").click();
  await submit(page, { Code: "C1" });
  await expect(cold).toContainText("0/100");
  await button(page, "Add a bin to Cold room").click();
  await submit(page, { Code: "C1" }, { error: "Another bin has this code." });
  await go(page, "/warehouse#items");
  await choose(page, "Beans", "Move");
  await submit(page, { Quantity: "10", Warehouse: "BR · Branch", Bin: "C1 (0/100)" });
  await toast(page, "Moved.");
  await expect(row(page, "BN1")).toContainText("40");
  await go(page, "/warehouse#places");
  await expect(page.getByText("10 of 100 pieces, 10% full")).toBeVisible();
  await page.screenshot({ path: "screens/warehouse_places.png", fullPage: true });
});

test("shipments: step by step, and the stock changes at the end", async ({ open }) => {
  const page = await open("depot");
  await go(page, "/warehouse#shipments");
  await button(page, "New shipment").first().click();
  await submit(page, { Direction: "Coming in", "Item code": "BN1", Quantity: "6", Carrier: "Aramex", "Shipping cost": "40", "Expected on": day(-1) });
  const one = row(page, "#1");
  await expect(one).toContainText("6 × Beans");
  await expect(one).toContainText("Late");
  for (const [press, then] of [["Confirm", "Waiting"], ["Mark as sent", "On the way"], ["Mark as arrived", "Arrived"], ["Start checking", "Being checked"]]) {
    await button(one, press).click();
    await expect(one).toContainText(then);
  }
  expect(await stock(page, "BN1")).toBe(40);
  await button(one, "Complete").click();
  await expect(one).toContainText("Completed");
  expect(await stock(page, "BN1")).toBe(46);
  const spent = (await api(page, "GET", "/api/records/expenses")).data;
  expect(spent.map((e) => [e.category, Number(e.amount)])).toEqual([["Shipping", 40]]);
  await button(page, "New shipment").first().click();
  await submit(page, { Direction: "Going out", "Item code": "BN1", Quantity: "4" });
  await choose(page, "#2", "Cancel shipment");
  await button(dialog(page), "Cancel shipment").click();
  await expect(row(page, "#2")).toContainText("Cancelled");
  expect(await stock(page, "BN1")).toBe(46);
});

test("the autopilot suggests a purchase, and a person approves, orders and receives it", async ({ open }) => {
  const page = await open("depot");
  await go(page, "/warehouse#autopilot");
  await expect(button(page, "Run now")).toBeDisabled();
  await page.getByRole("radio", { name: "Suggest" }).check();
  await field(page, "Warn before expiry (days)").fill("3");
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await expect(field(page, "Warn before expiry (days)")).toHaveValue("3");
  await depot(page, "ship", { sku: "BN1", amount: 44 });
  await button(page, "Run now").click();
  await toast(page, "The round is done.");
  await expect(panel(page, "Last round").locator("dd").first()).toHaveText("1");
  await page.screenshot({ path: "screens/warehouse_autopilot.png", fullPage: true });
  await go(page, "/products#purchases");
  const bought = row(page, "#1");
  await expect(bought).toContainText("30 × Beans");
  await expect(bought).toContainText("Suggested");
  await expect(bought).toContainText("Urgent");
  await button(bought, "Approve").click();
  await expect(bought).toContainText("Approved");
  await button(bought, "Mark as ordered").click();
  await button(bought, "Receive").click();
  await expect(field(dialog(page), "Arrived Beans")).toHaveValue("30");
  await submit(page);
  await expect(bought).toContainText("Received");
  expect(await stock(page, "BN1")).toBe(32);
});

test("one variation is bought, not the whole product", async ({ open }) => {
  const page = await open("depot");
  const catalog = (action, input) => api(page, "POST", "/api/app/catalog/run", { action, input });
  await go(page, "/warehouse");
  await catalog("fields.create", { input: { entityType: "product_physical", key: "colour", isVariantAxis: true, type: "select", label: { en: "Colour", ar: "" }, options: ["walnut", "black"].map((value) => ({ value, label: { en: value, ar: "" }, archived: false })) } });
  const { product } = await catalog("product.create", { input: { kind: "physical", name: "Chair", sku: "CHR", price: 250, cost: 120 } });
  await catalog("variant.generate", { productId: product.id, axes: [{ fieldKey: "colour", values: ["walnut", "black"] }] });
  await go(page, "/products#purchases");
  await button(page, "New purchase").first().click();
  await field(dialog(page), "Product").selectOption({ label: "Chair" });
  const forms = field(dialog(page), "Variation");
  await expect(forms.locator("option")).toHaveCount(3);
  await forms.selectOption({ index: 1 });
  await submit(page, { Quantity: "7", "Unit cost": "100" });
  await expect(row(page, "7 × Chair (")).toContainText("700");
  await button(row(page, "7 × Chair ("), "Mark as ordered").click();
  await button(row(page, "7 × Chair ("), "Receive").click();
  await submit(page);
  await expect(row(page, "7 × Chair (")).toContainText("Received");
  const left = (await catalog("variant.list", { productId: product.id })).items.map((v) => v.balance).sort();
  expect(left).toEqual([0, 7]);
});

test("the assistant answers, analyses and reports, and says so when it cannot", async ({ open }) => {
  const page = await open("depot");
  await go(page, "/warehouse#assistant");
  const ask = async (text) => {
    await field(page, "Your question").fill(text);
    await button(page, "Ask").click();
  };
  await ask("How much do I have?");
  await expect(page.getByText("You have 39 pieces.")).toBeVisible();
  await ask("AI-BREAKS");
  await expect(panel(page, "Ask about the stock").getByRole("alert")).toContainText("The AI did not answer.");
  await field(page, "Kind of analysis").selectOption({ label: "What looks wrong" });
  await button(page, "Analyse").click();
  await expect(panel(page, "Analysis")).toContainText("Two pieces are missing");
  await expect(panel(page, "Analysis")).toContainText("35 / 100");
  await button(page, "Check now").click();
  const now = panel(page, "What needs doing now");
  await expect(now).toContainText("Count the cold room");
  await expect(now).toContainText("Buy more beans");
  await button(page, "Write it").click();
  await expect(panel(page, "Daily report")).toContainText("39 pieces this morning");
  await button(page, "Write it").click();
  await expect(panel(page, "Daily report")).toContainText("already sent");
  await page.screenshot({ path: "screens/warehouse_assistant.png", fullPage: true });
});

test("a member works in the warehouse but does not steer the autopilot", async ({ open }) => {
  const page = await open("depot-staff");
  await go(page, "/warehouse");
  await expect(kpi(page, "Pieces in stock")).toBeVisible();
  await expect(kpi(page, "Shipments on the way")).not.toContainText("open purchases");
  await expect(page.getByRole("tab", { name: "Items", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Autopilot", exact: true })).toHaveCount(0);
  page.allowed.add(403);
  await expect(depot(page, "automation_engine")).rejects.toThrow("403");
});
