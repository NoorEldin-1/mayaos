// The legal adviser: laws come in at the platform, questions and documents of a workspace are answered from them.
import { button, dialog, expect, fill, go, panel, PHONE, remove, row, submit, sure, test, toast } from "./kit.mjs";

const NOTICE = "A written notice of 60 days is required before terminating an indefinite contract.";
const LAW = `${NOTICE}\n\nEvery employee takes twenty one days of paid holiday in each year of service.\n\nWages are paid through a bank once in every month, in the currency of the kingdom.`;
const fits = async (page, name) => {
  await page.screenshot({ path: `screens/${name}.png`, fullPage: true });
  const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
  expect(Math.max(...wide), `${name} is wider than the phone`).toBeLessThanOrEqual(1);
};
const ask = async (page, text) => {
  await page.getByLabel("Your question").fill(text);
  await page.getByLabel("Your question").press("Enter");
  await expect(page.getByLabel("Your question")).toHaveValue("");
};

test("a law comes in, and questions and documents are answered from it", async ({ open }) => {
  test.setTimeout(150_000);
  const boss = await open("boss");
  await go(boss, "/admin#legal");
  await expect(boss.getByText("No laws yet.")).toBeVisible();
  await button(boss, "Upload a law").click();
  await dialog(boss).locator('input[type="file"]').setInputFiles({ name: "labour.txt", mimeType: "text/plain", buffer: Buffer.from(LAW) });
  await fill(dialog(boss), { Title: "Labour law", Country: "Saudi Arabia", Type: "Law", "Issued by": "Ministry of Human Resources", "In force since": "2025-01-01" });
  await dialog(boss).locator('button[type="submit"]').click();
  await expect(dialog(boss)).toBeHidden();
  // The worker reads it, and the screen notices by itself.
  await expect(row(boss, "Labour law")).toContainText("Ready", { timeout: 40_000 });
  await expect(row(boss, "Labour law")).toContainText("3 articles");
  await boss.screenshot({ path: "screens/legal_library.png", fullPage: true });

  const page = await open("law");
  await go(page, "/legal-advisor#ask");
  await expect(page.getByText("Answers come from the laws of Saudi Arabia in our library, and nothing else.")).toBeVisible();
  await expect(button(page, "Ask")).toBeDisabled();
  await ask(page, "Which written notice of 60 days is required before terminating an indefinite contract?");
  await expect(page.getByText(`The library says: ${NOTICE}`)).toBeVisible();
  await page.getByText("Labour law · Article 1 · Ministry of Human Resources").click();
  await expect(page.locator("details[open]")).toContainText(NOTICE);
  await expect(page.getByText("An article nobody wrote")).toHaveCount(0);
  await expect(page.getByText(/not formal legal advice/)).toBeVisible();
  await ask(page, "Somebody stole from the shop, what now?");
  await expect(page.getByText("For a specialist")).toBeVisible();
  await expect(page.getByText(/requires a licensed criminal attorney/)).toBeVisible();
  await ask(page, "Zebra parking?");
  await expect(page.getByText("Not in the library")).toBeVisible();
  await page.screenshot({ path: "screens/legal_ask.png", fullPage: true });
  await button(page, "New").click();
  await expect(page.getByText("For a specialist")).toHaveCount(0);
  await page.getByRole("button", { name: /^Which written notice/ }).click();
  await expect(page.getByText("For a specialist")).toBeVisible();

  // A question that fails goes back to its box.
  page.allowed.add(422);
  await page.getByLabel("Your question").fill("AI-BREAKS please");
  await button(page, "Ask").click();
  await toast(page, "The legal adviser could not answer right now. Please try again.");
  await expect(page.getByLabel("Your question")).toHaveValue("AI-BREAKS please");

  await page.getByRole("tab", { name: "Check a document" }).click();
  await page.getByLabel("Text of the document").fill("Too short");
  await expect(button(page, "Check")).toBeDisabled();
  await page.getByLabel("Text of the document").fill(`${NOTICE} `.repeat(4));
  await button(page, "Check").click();
  const found = panel(page, "What was found");
  await expect(found).toContainText("It may end without notice.");
  await expect(found).toContainText("with a written notice");
  await expect(found).toContainText("Labour law · Article 1");
  await page.screenshot({ path: "screens/legal_check.png", fullPage: true });

  await page.getByRole("tab", { name: "Documents" }).click();
  // While the list is empty the same button is in the middle of it too.
  await button(page, "Add a document").first().click();
  await submit(page, { Title: "Supplier", Text: `${NOTICE} `.repeat(4) });
  await row(page, "Supplier").getByRole("button", { name: "Supplier" }).first().click();
  await button(page, "Check against the law").click();
  await expect(dialog(page)).toContainText("It does not say which goods.");
  await page.keyboard.press("Escape");

  // A member asks too, and does not see what the admin asked.
  const staff = await open("law-staff", { lang: "ar", ...PHONE });
  await go(staff, "/legal-advisor");
  await expect(staff.getByText("ما تسأل عنه يُحفظ هنا.")).toBeVisible();
  await staff.getByLabel("سؤالك").fill(NOTICE);
  await staff.getByRole("button", { name: "اسأل", exact: true }).click();
  await expect(staff.getByText(`The library says: ${NOTICE}`)).toBeVisible();
  await fits(staff, "legal_ask_ar_phone");
  await staff.getByRole("tab", { name: "مراجعة مستند" }).click();
  await expect(staff.getByLabel("نص المستند")).toBeVisible();
  await fits(staff, "legal_check_ar_phone");

  await go(boss, "/admin#legal");
  await boss.reload();
  const waiting = panel(boss, "Questions without an answer");
  await waiting.locator("li").filter({ hasText: "Zebra parking?" }).getByRole("button", { name: "Out of scope" }).click();
  await toast(boss, "Done.");
  await expect(waiting).not.toContainText("Zebra parking?");
  await button(boss, "Where to look").click();
  await dialog(boss).getByLabel("Which law?").fill("Saudi labour law");
  await button(dialog(boss), "Search").click();
  await expect(dialog(boss)).toContainText("Bureau of laws");
  await expect(dialog(boss)).toContainText("Check each address before you add it.");
  await boss.keyboard.press("Escape");
  await panel(boss, "Lists").getByRole("button", { name: "Add to the list" }).click();
  await submit(boss, { Code: "QA", "English name": "Qatar", "Arabic name": "قطر" });
  await expect(panel(boss, "Lists")).toContainText("Qatar");
  await remove(boss, "Delete: Qatar");
  await button(boss, "Rules of the legal adviser").click();
  await submit(boss, { "How close an article must be to answer": "0.6" });
  await row(boss, "Labour law").getByRole("button", { name: "Switch off" }).click();
  await sure(boss, "Switch off");
  await expect(row(boss, "Labour law")).toContainText("Off");
  await remove(boss, "Delete: Labour law");
  await expect(boss.getByText("No laws yet.")).toBeVisible();
});
