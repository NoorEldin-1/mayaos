import { button, csv, csvFile, day, dialog, expect, field, go, kpi, panel, remove, row, search, shownDay, submit, sure, test, toast, holds } from "./kit.mjs";

const upload = (page, file) => page.locator('main input[type="file"]').setInputFiles(file);

test("expenses: add, refuse, edit, search, export, delete", async ({ open }) => {
  const page = await open("money");
  await go(page, "/finance");
  await expect(page.getByText("Paid invoices and expenses draw this chart.")).toBeVisible();
  await button(page, "Go to invoices").click();
  await expect(page.getByText("No invoices yet.")).toBeVisible();
  await page.getByRole("tab", { name: "Expenses" }).click();
  await button(page, "Add an expense").first().click();
  await holds(field(dialog(page), "Date"), day());
  page.allowed.add(422);
  await submit(page, { Category: "Rent", Amount: "-1" }, { error: /0/ });
  await submit(page, { Amount: "3000", "Paid to": "Building" });
  await expect(row(page, "Rent")).toContainText("EGP 3,000");
  for (const [category, amount] of [["Ads", "1250.75"], ["Oops", "1"]]) {
    await button(page, "Add an expense").click();
    await submit(page, { Category: category, Amount: amount });
  }
  await button(page, "Rent").click();
  await submit(page, { Amount: "3500", Notes: "Went up" });
  await expect(row(page, "Rent")).toContainText("EGP 3,500");
  await remove(page, "Delete Oops");
  await search(page, "ads");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await search(page, "");
  await expect(page.locator("tbody tr")).toHaveCount(2);
  expect(await csv(page)).toContain(`"Rent","3500","${day()}","Building","","","false","Went up"`);
});

test("invoices: totals with tax, refusals, view, print", async ({ open }) => {
  const page = await open("money");
  await go(page, "/finance#invoices");
  await button(page, "New invoice").first().click();
  const d = dialog(page);
  await expect(field(d, "Tax %")).toHaveValue("14");
  await field(d, "Description").first().fill("Beans, monthly");
  await field(d, "Quantity").first().fill("2");
  await field(d, "Unit price").first().fill("1000.50");
  await button(d, "Add a line").click();
  await field(d, "Description").nth(1).fill("تدريب");
  await field(d, "Unit price").nth(1).fill("500");
  page.allowed.add(422);
  await submit(page, {}, { error: "Choose a customer or write their name." });
  await submit(page, { "Or write a name": "Blue Door", Due: day(-3) }, { error: "The due date is before the invoice date." });
  await submit(page, { Due: day(14), Notes: "Thank you" });
  // 2 × 1000.50 + 500 = 2501, and 14% of it is 350.14
  await expect(row(page, "Blue Door")).toContainText("EGP 2,851.14");
  await button(page, "#1").click();
  const paper = page.locator("#invoice");
  for (const text of ["Beans, monthly", "EGP 2,001", "تدريب", "EGP 2,501", "Tax 14%", "EGP 350.14", "EGP 2,851.14", shownDay(14), "Thank you", "Studio money"]) await expect(paper).toContainText(text);
  const [print] = await Promise.all([page.waitForEvent("popup"), button(page, "Print or save as PDF").click()]);
  await expect(print.locator("#invoice")).toContainText("EGP 2,851.14");
  await print.close();
  await button(page, "Back").click();
  await button(page, "Edit #1").click();
  await expect(field(dialog(page), "Description").nth(1)).toHaveValue("تدريب");
  await submit(page, { "Tax %": "0" });
  await expect(row(page, "Blue Door")).toContainText("EGP 2,501");
  await button(page, "Edit #1").click();
  await submit(page, { "Tax %": "14" });
  await expect(row(page, "Blue Door")).toContainText("EGP 2,851.14");
});

test("invoices: sent, paid, undone, void, overdue, and the overview after them", async ({ open }) => {
  const page = await open("money");
  await go(page, "/finance#invoices");
  for (const [name, price, from, to] of [["Late Cafe", "100", day(-30), day(-2)], ["Void Shop", "200", day(), day(14)], ["Draft Shop", "300", day(), day(14)]]) {
    await button(page, "New invoice").first().click();
    await submit(page, { "Or write a name": name, Description: "Coffee", "Unit price": price, "Tax %": "0", Date: from, Due: to });
    await expect(row(page, name)).toBeVisible();
  }
  for (const name of ["Blue Door", "Late Cafe", "Void Shop"]) {
    await button(row(page, name), "Mark as sent").click();
    await sure(page, "Yes, it was sent");
  }
  await expect(row(page, "Late Cafe")).toContainText("Overdue");
  await expect(button(page, "Edit #1")).toHaveCount(0);
  await expect(button(page, "Delete #1")).toHaveCount(0);
  await button(row(page, "Void Shop"), "Void").click();
  await sure(page, "Void it");
  await expect(row(page, "Void Shop")).toContainText("Void");
  await expect(button(row(page, "Void Shop"), "Mark as sent")).toHaveCount(0);
  await button(row(page, "Blue Door"), "Mark as paid").click();
  await sure(page, "Yes, it is paid");
  await expect(row(page, "Blue Door")).toContainText("Paid");
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(kpi(page, "Income this month")).toContainText("EGP 2,851.14");
  await expect(kpi(page, "Expenses this month")).toContainText("EGP 4,750.75");
  await expect(kpi(page, "Waiting to be paid")).toContainText("EGP 100");
  await expect(kpi(page, "Overdue")).toContainText("1 invoices");
  await expect(panel(page, "Where the money goes, last 90 days")).toContainText("Rent");
  await page.getByText("Show as a table").click();
  await expect(panel(page, "Income and expenses, last 12 months").locator("tbody tr").last()).toContainText("EGP 4,750.75");
  await page.getByRole("tab", { name: "Invoices" }).click();
  await button(row(page, "Blue Door"), "Undo payment").click();
  await sure(page, "Undo it");
  await expect(row(page, "Blue Door")).toContainText("Sent");
  await remove(page, "Delete #4");
  await page.getByRole("combobox", { name: "Status" }).selectOption({ label: "Void" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Status" }).selectOption("");
  await search(page, "2");
  await expect(row(page, "Late Cafe")).toBeVisible();
});

test("bank: import, repeat, match, unmatch, new expense", async ({ open }) => {
  const page = await open("money");
  await go(page, "/finance#bank");
  page.allowed.add(422);
  await upload(page, csvFile("name,city\nA,B"));
  await toast(page, "needs a date column and an amount column");
  const statement = `Date,Description,Amount\n${day()},TRANSFER BLUE DOOR,"2,851.14"\n${day()},Rent of the shop,-3500\n${day()},CARD PAPER CUPS,(99.50)\n${day()},Unknown sender,77\nnot a day,x,1\n`;
  await upload(page, csvFile(statement));
  await toast(page, "4 lines added, 0 already here, 1 skipped.");
  await expect(page.getByText("4 lines still to match")).toBeVisible();
  await upload(page, csvFile(statement));
  await toast(page, "0 lines added, 4 already here, 1 skipped.");
  await page.getByRole("button", { name: /Match: #1 Blue Door/ }).click();
  await expect(row(page, "TRANSFER BLUE DOOR")).toContainText("Unmatch");
  await page.getByRole("button", { name: /Match: Rent/ }).click();
  await expect(page.getByText("2 lines still to match")).toBeVisible();
  await button(row(page, "Unknown sender"), "Choose invoice").click();
  await expect(dialog(page)).toContainText("No sent invoice has this exact amount.");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await button(row(page, "CARD PAPER CUPS"), "New expense").click();
  await submit(page, { Category: "Supplies" });
  await expect(page.getByText("1 lines still to match")).toBeVisible();
  await page.getByRole("tab", { name: "Expenses" }).click();
  await expect(row(page, "Supplies")).toContainText("EGP 99.5");
  await page.getByRole("tab", { name: "Invoices" }).click();
  await expect(row(page, "Blue Door")).toContainText("Paid");
  // Money that is in the bank cannot be marked as unpaid here.
  await button(row(page, "Blue Door"), "Undo payment").click();
  await sure(page, "Undo it");
  await toast(page, "Unmatch it first.");
  await page.getByRole("tab", { name: "Bank" }).click();
  await button(row(page, "TRANSFER BLUE DOOR"), "Unmatch").click();
  await expect(page.getByText("2 lines still to match")).toBeVisible();
  await button(row(page, "TRANSFER BLUE DOOR"), "Choose invoice").click();
  await submit(page);
  await expect(page.getByText("1 lines still to match")).toBeVisible();
});

test("bank: an Arabic statement from an older Excel, with debit and credit apart", async ({ open }) => {
  const page = await open("money");
  await go(page, "/finance#bank");
  // التاريخ;البيان;مدين;دائن, then إيجار, in windows-1256
  const arabic = Buffer.from([0xc7, 0xe1, 0xca, 0xc7, 0xd1, 0xed, 0xce, 0x3b, 0xc7, 0xe1, 0xc8, 0xed, 0xc7, 0xe4, 0x3b, 0xe3, 0xcf, 0xed, 0xe4, 0x3b, 0xcf, 0xc7, 0xc6, 0xe4, 0x0d, 0x0a]);
  const line = Buffer.concat([Buffer.from("15/11/2026;"), Buffer.from([0xc5, 0xed, 0xcc, 0xc7, 0xd1]), Buffer.from(";120;\r\n")]);
  await upload(page, csvFile(Buffer.concat([arabic, line])));
  await toast(page, "1 lines added, 0 already here, 0 skipped.");
  await expect(row(page, "إيجار")).toContainText("15 Nov 2026");
  await expect(row(page, "إيجار")).toContainText("-EGP 120");
});

test("an ordinary member does not see the money", async ({ open }) => {
  const page = await open("money-staff");
  page.allowed.add(403);
  await go(page, "/finance#invoices");
  await expect(page.getByText("Only admins of this workspace can open this section.")).toBeVisible();
  const status = await page.evaluate(async () => (await fetch("/api/records/invoices")).status);
  expect(status).toBe(403);
});
