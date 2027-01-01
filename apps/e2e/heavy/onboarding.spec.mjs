// The first setup: all ten steps, leaving and coming back, an AI that breaks, and what can be changed afterwards.
import { api, button, expect, fill, go, PHONE, test, toast, holds } from "./kit.mjs";

const title = (page, name) => expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
const next = (page) => button(page, "Continue").click();
const group = (page, label) => page.getByRole("group", { name: label }).first();
const pick = async (page, answers) => {
  for (const [label, choices] of Object.entries(answers)) {
    for (const choice of [choices].flat()) {
      const one = group(page, label).getByRole("radio", { name: choice });
      if (await one.count()) await one.first().check();
      else await group(page, label).getByRole("button", { name: choice, exact: true }).click();
    }
  }
};
const facts = (products) => ({ "Who is your ideal customer?": "Offices", "What problem do you solve for them?": "Bad coffee", "Your main products or services": products, "What sets you apart?": "Roasted weekly" });
const first = { Industry: "Restaurants, food and drinks", Country: "Egypt" };

/** Answers whatever is asked, by its shape. */
async function answerAll(page) {
  for (const tab of await page.getByRole("tab").all()) {
    await tab.click();
    for (const q of await page.locator('main [data-question]').all()) {
      for (const radios of await q.getByRole("radiogroup").all()) await radios.locator("label").first().click();
      for (const many of await q.locator('[role="group"]').all()) await many.getByRole("button").first().click();
      for (const list of await q.getByRole("combobox").all()) await list.selectOption({ index: 1 });
      const color = q.locator('button[data-kind="color"]').first();
      if (await color.count()) {
        await color.click();
        await page.getByLabel("Code", { exact: true }).fill("#112233");
        await page.keyboard.press("Enter");
        await holds(color, "#112233");
      }
      for (const text of await q.locator("input:not([type], [data-kind], [aria-hidden]), input[type=text]:not([data-kind], [aria-hidden]), textarea").all()) await text.fill("Warm");
    }
  }
}

test("the ten steps are walked, left in the middle and finished", async ({ open }) => {
  test.slow();
  const page = await open("voice");
  await go(page, "/dashboard");
  await page.getByRole("link", { name: "Start the setup" }).click();
  await title(page, "Your business");
  await expect(page.getByText("Hint for Business Identity")).toBeVisible();
  await expect(button(page, "Continue")).toBeDisabled();
  await fill(page, { "Brand name": "Nile Roasters", ...first });
  await pick(page, { "Team size": "6–20", "Company age": /^New/, "Where do you sell?": "Both", "Do you have more than one branch?": "No" });
  await expect(page.getByText("1 required answer left")).toBeVisible();
  await pick(page, { "Languages you work in": ["English", "Arabic"] });
  await expect(page.getByText("All set")).toBeVisible();
  await next(page);

  await title(page, "What you sell, and to whom");
  await fill(page, facts("Coffee beans"));
  await pick(page, { "Who do you sell to?": "Companies", "Price range": "Medium", "How do new customers find you?": "Referrals", "Your biggest challenge now": "Competition", "Your main goal with MayaOS": "Sell more", "Channels you use today": ["Instagram", "WhatsApp"] });
  await button(page, "Save and exit").click();
  await page.waitForURL("**/dashboard");

  // Back where they were, with everything still filled in.
  await go(page, "/onboarding");
  await title(page, "What you sell, and to whom");
  await expect(page.getByLabel("Your main products or services")).toHaveValue("Coffee beans");
  await next(page);

  await title(page, "How the AI speaks for you");
  await expect(page.getByText(/^0 of \d+ answered$/)).toBeVisible({ timeout: 30_000 });
  await answerAll(page);
  await expect(page.getByText(/^(\d+) of \1 answered$/)).toBeVisible();
  await next(page);

  await title(page, "Rules and approval");
  await pick(page, { "Who approves content before it is published?": "The owner", "Should the AI answer customers by itself?": /^No/ });
  await fill(page, { "Rules the AI must follow": "no dates" });
  await button(page, "Improve").click();
  await expect(page.getByLabel("Rules the AI must follow")).toHaveValue("Improved: no dates");
  await next(page);

  await title(page, "Your goals");
  await button(page, "Suggest for me").click();
  await expect(group(page, "Your main goals for the next 6 months").getByRole("button", { name: "Sell more" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("The customer you want more of")).toHaveValue("Offices that drink good coffee");
  await next(page);
  await title(page, "Budget");
  await next(page);

  await title(page, "What you already have");
  await page.locator('input[type="file"]').setInputFiles({ name: "customers.csv", mimeType: "text/csv", buffer: Buffer.from("name,email\nSalma Nabil,salma@example.com") });
  await expect(page.getByText("1 added", { exact: false })).toBeVisible();
  await button(page, "Back").click();
  await title(page, "Budget");
  await next(page);
  await next(page);

  await title(page, "Where to begin");
  await button(page, "Suggest for me").click();
  await expect(group(page, "Which one comes first?").getByRole("radio", { name: /^Marketing/ })).toBeChecked();
  await next(page);

  await title(page, "Your documents");
  await page.locator('input[type="file"]').setInputFiles({ name: "prices.txt", mimeType: "text/plain", buffer: Buffer.from("Espresso costs 90.") });
  await expect(page.locator("main li").filter({ hasText: "prices.txt" })).toContainText("Ready", { timeout: 30_000 });
  await next(page);

  await title(page, "Ready");
  await expect(page.getByRole("heading", { name: "Your AI is ready" })).toBeVisible({ timeout: 60_000 });
  await button(page, "Open the workspace").click();
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("link", { name: "Start the setup" })).toHaveCount(0);
  await go(page, "/onboarding");
  await page.waitForURL("**/dashboard");
});

test("afterwards the voice and the answers can be changed", async ({ open }) => {
  test.slow();
  const page = await open("voice");
  await go(page, "/brand-voice");
  // The rules of the fourth step are still being taken in.
  await expect.poll(async () => (await api(page, "GET", "/api/onboarding")).generation, { timeout: 60_000 }).toMatchObject({ status: "completed", version: 2 });
  await page.reload();
  await expect(page.getByLabel("How the brand speaks")).toHaveValue("Speak warmly and briefly.");
  await fill(page, { "How the brand speaks": "Short and dry." });
  await button(page, "Save").first().click();
  await toast(page, "Saved. The AI follows it from now on.");
  await expect(page.getByText(/^Version 3,/)).toBeVisible();

  await page.getByRole("tab", { name: "Business profile" }).click();
  await button(page, "Save").click();
  await toast(page, "Saved. The AI already knows these answers.");
  await fill(page, { City: "Giza" });
  await button(page, "Save").click();
  await toast(page, "Saved. The AI is learning the new answers.");
  await toast(page, "The AI now works from your answers (version 4).").catch(async () => {
    await expect(page.getByText("The version in use stays until the new one is finished.")).toBeVisible({ timeout: 60_000 });
  });
  expect((await api(page, "GET", "/api/onboarding")).prompt_version).toBe(4);
});

test("a member sees the voice and changes nothing", async ({ open }) => {
  const page = await open("voice-staff");
  await go(page, "/brand-voice");
  await expect(page.getByLabel("How the brand speaks")).toBeDisabled();
  const other = await open("stuck-staff");
  await go(other, "/onboarding");
  await expect(other.getByText("An admin of this workspace does the setup.", { exact: false })).toBeVisible();
});

test("an AI that breaks holds nobody up, says why, and can be tried again", async ({ open }) => {
  test.slow();
  const page = await open("stuck");
  await go(page, "/onboarding");
  const answers = { name: "Nile", industry: "restaurant_fnb", region: "Egypt", company_size: "1-5", company_age: "Startup", business_model: "Hybrid", has_branches: false, working_languages: ["English"] };
  const context = { business_type: "B2C", price_range: "Budget", target_market: "x", core_problem_solved: "x", products_services: "AI-BREAKS", differentiator: "x", acquisition_channels: ["ads"], main_challenge: "awareness", maya_primary_goal: "grow_audience", active_channels: ["instagram"] };
  await api(page, "POST", "/api/onboarding/save-scene", { scene: 1, answers });
  await api(page, "POST", "/api/onboarding/save-scene", { scene: 2, answers: context });
  await go(page, "/onboarding");
  await title(page, "How the AI speaks for you");
  await expect(page.getByText("These are our standard questions", { exact: false })).toBeVisible({ timeout: 60_000 });
  await api(page, "POST", "/api/onboarding/generate-prompts");
  await api(page, "POST", "/api/onboarding/save-progress", { scene: 9 });
  await go(page, "/onboarding");
  await title(page, "Ready");
  await expect(page.getByRole("heading", { name: "Your AI could not be prepared" })).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("AI provider is temporarily down")).toBeVisible();

  await api(page, "POST", "/api/onboarding/save-scene", { scene: 2, answers: { ...context, products_services: "Coffee" } });
  await button(page, "Try again").click();
  await expect(page.getByRole("heading", { name: "Your AI is ready" })).toBeVisible({ timeout: 60_000 });
});

test("on a phone in Arabic nothing is cut off", async ({ open }) => {
  const page = await open("stuck", { lang: "ar", ...PHONE });
  const fits = async () => expect(await page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth)))).toBeLessThanOrEqual(0);
  await go(page, "/onboarding");
  for (let i = 0; i < 4; i++) {
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await fits();
    const back = button(page, "رجوع");
    if (!(await back.count())) break;
    await back.click();
  }
  await go(page, "/brand-voice#profile");
  await expect(page.getByRole("heading", { name: "صوت العلامة" })).toBeVisible();
  await expect(page.getByText("اسم العلامة التجارية")).toBeVisible();
  await fits();
});
