// The knowledge base: files and notes, what the AI makes of them, and what happens when it cannot.
import { api, button, dialog, expect, field, fill, go, PHONE, remove, submit, test, toast } from "./kit.mjs";

const item = (page, text) => page.locator("main li").filter({ hasText: text });
const give = (page, ...files) => page.locator('input[type="file"]').setInputFiles(files.map(([name, text]) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) })));
const asks = async (page, text) => (await api(page, "POST", "/api/inbox/agent/try", { text })).reply;

test("a file is read in the background, answers a customer, and is forgotten once deleted", async ({ open }) => {
  const page = await open("books");
  await go(page, "/knowledge-base");
  await expect(page.getByText("No files yet.", { exact: false })).toBeVisible();
  await give(page, ["أسعار القهوة.txt", "The espresso machine costs 900 pounds."], ["empty.txt", "   "]);
  await toast(page, "Uploaded");
  await expect(item(page, "أسعار القهوة.txt")).toContainText("Ready", { timeout: 30_000 });
  await expect(item(page, "أسعار القهوة.txt")).toContainText("1 part");
  await expect(item(page, "empty.txt")).toContainText("No text was found in this file.", { timeout: 30_000 });
  expect(await asks(page, "How much is the espresso machine?")).toContain("900 pounds");
  await remove(page, "Delete: أسعار القهوة.txt");
  await expect(item(page, "أسعار القهوة.txt")).toHaveCount(0);
  expect(await asks(page, "How much is the espresso machine?")).toBe("");
  await remove(page, "Delete: empty.txt");
});

test("a file of the wrong kind is refused and says why", async ({ open }) => {
  const page = await open("books");
  page.allowed.add(422);
  await go(page, "/knowledge-base");
  await give(page, ["price.pdf", "this is not a PDF"]);
  await toast(page, "This file is damaged or is not what its name says.");
  await expect(page.getByText("No files yet.", { exact: false })).toBeVisible();
});

test("a note is written, fails with the AI, is corrected and works", async ({ open }) => {
  const page = await open("books-staff");
  await go(page, "/knowledge-base");
  await button(page, "Add note").first().click();
  await submit(page, { Title: "Delivery", Type: "Policy", Category: "Shop", Content: "AI-BREAKS" });
  await expect(item(page, "Delivery")).toContainText("Policy · Shop");
  await expect(item(page, "Delivery")).toContainText("it cannot be searched yet", { timeout: 60_000 });
  await button(page, "Try again: Delivery").click();
  await expect(item(page, "Delivery")).toContainText("Failed", { timeout: 60_000 });
  await button(page, "Edit: Delivery").click();
  await expect(field(dialog(page), "Content")).toHaveValue("AI-BREAKS");
  await fill(dialog(page), { Content: "We deliver on Sunday." });
  await submit(page);
  await expect(item(page, "Delivery")).toContainText("Ready", { timeout: 30_000 });
  await page.reload();
  await expect(item(page, "Delivery")).toContainText("Ready");
});

test("on a phone in Arabic nothing is cut off", async ({ open }) => {
  const page = await open("books", { lang: "ar", ...PHONE });
  await go(page, "/knowledge-base");
  await expect(page.getByRole("heading", { name: "قاعدة المعرفة" })).toBeVisible();
  await expect(button(page, "رفع ملفات").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
