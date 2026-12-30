// The marketing page: what was published, campaigns, emails to customers and reports.
import { api, BASE, button, day, dialog, expect, field, fill, go, kpi, panel, PHONE, remove, row, submit, test, toast } from "./kit.mjs";

const post = (page, text) => page.locator("main li").filter({ hasText: text });

test("overview: numbers, what needs attention, and the way to it", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#overview");
  await expect(kpi(page, "Posts published")).toContainText("5");
  await expect(kpi(page, "Engagement")).toContainText("65");
  await expect(panel(page, "Best posts").locator("li").first()).toContainText("Market post 1");
  await expect(panel(page, "Best times").locator("li").first()).toBeVisible();
  await page.getByRole("link", { name: /failed/i }).first().click();
  await expect(page.locator("main li")).toHaveCount(1);
  await expect(post(page, "Never went out")).toContainText("The page refused it");
});

test("content: search, filter, copy to another channel, campaign, delete", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#campaigns");
  await button(page, "New campaign").click();
  await submit(page, { Name: "Spring", Goal: "Engagement", "Target number": 100, "Page the campaign sends people to": "https://example.com/spring" });
  await go(page, "/marketing#content");
  await expect(page.locator("main li")).toHaveCount(6);
  await field(page, "Search posts").fill("post 2");
  await expect(page.locator("main li")).toHaveCount(1);
  await field(page, "Search posts").fill("");
  await field(page, "Order").selectOption("likes");
  await expect(page.locator("main li").first()).toContainText("Market post 1");
  await button(post(page, "Market post 1"), "Copy as a draft").click();
  await expect(dialog(page)).toContainText("Nothing is published");
  await dialog(page).getByRole("checkbox").first().check();
  await dialog(page).getByRole("button", { name: /draft/i }).click();
  await expect(dialog(page)).toBeHidden();
  await field(page, "Status").selectOption("DRAFT");
  await expect(page.locator("main li")).toHaveCount(1);
  await post(page, "Market post 1").getByRole("checkbox").check();
  await button(page, "Delete").click();
  await button(dialog(page), "Delete").click();
  await expect(page.locator("main")).toContainText("No post matches.");
  await field(page, "Status").selectOption("PUBLISHED");
  for (const n of [1, 5]) await post(page, `Market post ${n}`).getByRole("checkbox").check();
  await expect(page.getByRole("region", { name: "Chosen posts" })).toContainText("2 chosen");
  await field(page, "Put in a campaign").selectOption({ label: "Spring" });
  await expect(post(page, "Market post 5")).toContainText("Spring");
});

test("campaign: results from posts, visits and customers", async ({ open }) => {
  const page = await open("market");
  const visitor = await open(null, { ip: "10.9.0.1" });
  const [c] = (await (await go(page, "/marketing#campaigns"), api(page, "GET", "/api/marketing/campaigns"))).campaigns;
  // The page itself is outside: only where the link leads matters.
  const answer = await visitor.request.get(`${BASE}/go/${c.code}`, { maxRedirects: 0, headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0" } });
  expect(answer.headers().location).toBe(`https://example.com/spring?utm_source=mayaos&utm_campaign=${c.code}`);
  await go(page, "/sales#contacts");
  await button(page, "Add a contact").first().click();
  await submit(page, { Name: "Nadia", Email: "nadia@example.com", "Came through campaign": "Spring" });
  await go(page, "/marketing#campaigns");
  await page.getByText("Spring", { exact: true }).first().click();
  await expect(kpi(page, "Engagement")).toContainText("52");
  await expect(kpi(page, "Visits")).toContainText("1");
  await expect(kpi(page, "Customers")).toContainText("1");
  await expect(page.getByRole("progressbar", { name: "Progress to the target" })).toHaveAttribute("aria-valuenow", "52");
  await expect(panel(page, "Short link")).toContainText(`/go/${c.code}`);
});

test("feed: every page beside the other", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#timeline");
  const feed = page.getByRole("region", { name: "Page market" }).first();
  await expect(feed.getByRole("article")).toHaveCount(5);
  await expect(feed.getByRole("article").first()).toContainText("Market post 1");
});

test("emails: write with AI, choose who, keep the draft; sending waits for a mail server", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#email");
  await expect(page.getByRole("note")).toContainText("not set up");
  await button(page, "New email").click();
  await field(page, "What is the email about?").fill("We open on Fridays");
  await button(page, "Write a draft").click();
  await expect(field(page, "Subject")).toHaveValue("News: We open on Fridays");
  await expect(page.frameLocator('iframe[title="Preview of the email"]').getByText("Have a look")).toBeVisible();
  const audience = panel(page, "Who gets it");
  await expect(audience).toContainText("1 people will get it");
  await button(audience, "Customer").click();
  await expect(audience).toContainText("0 people will get it");
  await button(audience, "Customer").click();
  await expect(button(page, "Send")).toBeDisabled();
  await button(page, "Save draft").click();
  await expect(row(page, "News: We open on Fridays").first()).toContainText("Draft");
  await row(page, "News: We open on Fridays").first().getByText("News: We open on Fridays").first().click();
  await fill(page, { Subject: "Fridays too" });
  await button(page, "Save draft").click();
  await expect(row(page, "Fridays too").first()).toBeVisible();
  await remove(page, "Delete News: We open on Fridays");
  const member = await open("market-staff");
  await go(member, "/marketing#email");
  await expect(member.locator("main")).toContainText("Only admins");
});

test("reports: make one, let AI sum it up, share it, stop sharing", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#reports");
  await page.getByRole("combobox", { name: /Automatic report/ }).selectOption("week");
  await toast(page, "Saved");
  await button(page, "New report").click();
  await submit(page, { Title: "Spring report", From: day(-6), To: day() });
  await expect(page.getByRole("heading", { name: "Spring report" })).toBeVisible();
  await page.getByRole("button", { name: /Write/ }).click();
  await expect(panel(page, "Summary")).toContainText("You published 5 posts and got 65 engagements.");
  await page.getByRole("button", { name: "Share" }).first().click();
  const link = panel(page, "Anyone with this link can read the report");
  await expect(link).toBeVisible();
  const path = /\/marketing-report\/[\w-]+/.exec((await link.innerText()) + (await link.innerHTML()))[0];
  const visitor = await open(null, { ip: "10.9.0.2", lang: "ar" });
  await go(visitor, path);
  await expect(visitor.getByRole("heading", { name: "Spring report" })).toBeVisible();
  await expect(visitor.getByText("You published 5 posts")).toBeVisible();
  await button(page, "Stop sharing").click();
  await expect(link).toHaveCount(0);
  visitor.allowed.add(404);
  await go(visitor, path);
  await expect(visitor.getByText("You published 5 posts")).toHaveCount(0);
});

test("composer: write a post with AI from a ready prompt", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#compose");
  await page.getByRole("button", { name: "Schedule a post" }).first().click();
  await button(page, "Write with AI").click();
  await page.getByRole("group", { name: "Ready prompts" }).getByRole("button").first().click();
  await expect(field(page, "What is the post about?")).not.toHaveValue("");
  await field(page, "What is the post about?").fill("Fresh beans");
  await button(page, "Write").click();
  await expect(page.locator(".ProseMirror")).toHaveText("Written: Topic: Fresh beans");
  await button(page, "Save Draft").click();
  await expect(page.locator(".ProseMirror")).toHaveCount(0);
  await go(page, "/marketing#content");
  await expect(post(page, "Written: Topic: Fresh beans")).toContainText("Draft");
});

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const composer = (page) => panel(page, "Compose a post");

test("making content: the AI writes, another version is chosen, a picture is drawn, the post is planned", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#compose");
  const box = composer(page);
  await expect(button(box, "Generate")).toBeDisabled();
  await field(box, "What's the post about?").fill("Coffee on Fridays");
  await field(box, "Platform").selectOption("facebook");
  await button(box, "Generate").click();
  await expect(field(box, "Caption")).toHaveValue("Good news: Coffee on Fridays");
  await expect(button(box, "Remove #fresh")).toBeVisible();
  await button(box, "Did you hear? Coffee on Fridays").click();
  await expect(field(box, "Caption")).toHaveValue("Did you hear? Coffee on Fridays");
  await button(box, "Remove #beans").click();
  await field(box, "Hashtags").fill("friday");
  await field(box, "Hashtags").press("Enter");
  await expect(button(box, "Remove #friday")).toBeVisible();
  await button(box, "Draw one with AI").click();
  await expect(box.getByAltText("File 1 of the post")).toBeVisible({ timeout: 30_000 });
  // The words that were changed while it was drawn are still there.
  await expect(field(box, "Caption")).toHaveValue("Did you hear? Coffee on Fridays");
  await page.screenshot({ path: "screens/content_compose.png", fullPage: true });
  await button(box, "Schedule").click();
  await toast(page, "Scheduled");
  await expect(button(box, "Generate")).toBeVisible();
  await go(page, "/marketing#content");
  await field(page, "Status").selectOption("QUEUE");
  await expect(post(page, "Did you hear? Coffee on Fridays")).toContainText("#fresh #friday");
  await expect(post(page, "Did you hear? Coffee on Fridays")).toContainText("Page market");
  await page.screenshot({ path: "screens/content_list.png", fullPage: true });
});

test("making content: by hand, for a channel that is not connected, and changed later", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#compose");
  await button(page, "Write my own").click();
  const box = composer(page);
  await expect(button(box, "Save draft")).toBeDisabled();
  await field(box, "Title").fill("By hand");
  await field(box, "Platform").selectOption("x");
  await expect(box).toContainText("X is not connected");
  await field(box, "Caption").fill("a".repeat(281));
  await expect(box).toContainText("281 / 280");
  await expect(box).toContainText("Longer than X allows");
  await field(box, "Caption").fill("Written by a person");
  await box.locator('input[type="file"]').setInputFiles({ name: "pixel.png", mimeType: "image/png", buffer: PIXEL });
  await expect(box.getByAltText("File 1 of the post")).toBeVisible();
  page.allowed.add(422);
  await button(box, "Publish now").click();
  await toast(page, "Connect X in Integrations first");
  await expect(field(box, "Caption")).toHaveValue("Written by a person");
  await button(box, "Save draft").click();
  await toast(page, "Saved as a draft");
  await go(page, "/marketing#content");
  const mine = post(page, "Written by a person");
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText("By hand");
  await button(mine, "Edit the post").click();
  await field(dialog(page), "Caption").fill("Changed by a person");
  await button(dialog(page), "Remove file 1").click();
  await button(dialog(page), "From the library").click();
  await dialog(page).getByRole("region", { name: "Media library" }).getByRole("button", { name: /^Attach / }).first().click();
  await expect(dialog(page).getByAltText("File 1 of the post")).toBeVisible();
  await button(dialog(page), "Save draft").click();
  await expect(dialog(page)).toBeHidden();
  await expect(post(page, "Changed by a person")).toHaveCount(1);
  // A live post is not changed here.
  await expect(button(post(page, "Market post 1"), "Edit the post")).toHaveCount(0);
});

test("making content: a carousel, a batch for the week, and the brand", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#compose");
  const brand = panel(page, "Branding");
  await field(brand, "Main colour").fill("blue");
  await expect(brand).toContainText("Write a colour such as #1A2B3C.");
  await fill(brand, { "Main colour": "1a2b3c", "Name on the networks": "@market" });
  await button(brand, "Save").click();
  await toast(page, "Saved");
  await brand.locator('input[type="file"]').setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PIXEL });
  await expect(brand.getByAltText("Your logo")).toBeVisible();
  await button(brand, "Test picture making").click();
  await toast(page, "Pictures work.");
  const slides = panel(page, "Carousel");
  await field(slides, "Topic").fill("roasting");
  await button(slides, "Generate carousel").click();
  await expect(page.getByRole("status").filter({ hasText: "Drafts added to Content: 1" }).first()).toBeVisible({ timeout: 40_000 });
  const week = panel(page, "Week batch");
  await fill(week, { "Theme of the week": "Good mornings", "How many": "3" });
  await button(week, "Generate batch").click();
  await expect(page.getByRole("status").filter({ hasText: "Drafts added to Content: 3" }).first()).toBeVisible({ timeout: 40_000 });
  await go(page, "/marketing#content");
  await field(page, "Search posts").fill("Good mornings");
  await expect(page.locator("main li")).toHaveCount(3);
  await field(page, "Search posts").fill("Swipe through roasting");
  await expect(page.locator("main li")).toHaveCount(1);
  await expect(page.locator("main li")).toContainText("Carousel");
});

test("making content: in Arabic on a phone", async ({ open }) => {
  const page = await open("market-staff", { lang: "ar", ...PHONE });
  await go(page, "/marketing#compose");
  await page.getByLabel("عمّ يتحدث المنشور؟").fill("قهوة الجمعة");
  await button(page, "توليد").click();
  await expect(page.getByLabel("النص", { exact: true })).toHaveValue(/قهوة الجمعة/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "screens/content_phone.png", fullPage: true });
});

test("planning: a plan from the first idea to the calendar", async ({ open }) => {
  const page = await open("plan");
  page.allowed.add(422);
  await go(page, "/marketing#strategy");
  await expect(panel(page, "Where the posts stand")).toBeVisible();
  await page.screenshot({ path: "screens/plan_overview.png", fullPage: true });
  await button(page.locator("main"), "New plan").first().click();
  const box = dialog(page);
  await expect(button(box, "Make the plan")).toBeDisabled();
  await fill(box, { "Name of the plan": "Morning cups", Theme: "Why the first cup of the day matters", Goal: "Engagement", "How often": "3 times a week", "For how long": "1 week", Tone: "Casual", "Look of the pictures": "Warm light" });
  await expect(box.getByRole("checkbox", { name: "Facebook" })).toBeChecked();
  await expect(box.getByRole("checkbox", { name: "Instagram" })).toHaveCount(0);
  await page.screenshot({ path: "screens/plan_wizard.png" });
  await button(box, "Make the plan").click();
  await expect(page.getByRole("heading", { name: "Morning cups" })).toBeVisible();
  await expect(page.locator("main")).toContainText("3 of 3 posts ready", { timeout: 60_000 });
  const idea = page.locator("main li").filter({ hasText: "Planned idea 1" }).first();
  await expect(idea).toContainText("Good news: Planned idea 1");
  await page.screenshot({ path: "screens/plan_detail.png", fullPage: true });
  await button(idea, "Edit or schedule the post").click();
  await field(dialog(page), "Caption").fill("Words of a person");
  await button(dialog(page), "Save draft").click();
  await expect(dialog(page)).toBeHidden();
  await expect(idea).toContainText("Words of a person");
  await button(page.locator("main li").filter({ hasText: "Planned idea 3" }).first(), "Delete the post").click();
  await button(dialog(page), "Delete").click();
  await expect(page.locator("main")).toContainText("2 of 2 posts ready");
  await button(page.locator("main"), "Schedule").click();
  await button(dialog(page), "Schedule").click();
  await toast(page, "Scheduled: 2");
  await expect(idea).toContainText("Scheduled");
  await button(page, "Upcoming").click();
  await button(page, "30 days").click();
  await expect(page.locator("main")).toContainText("Planned idea 2");
  await button(page, "Library").click();
  await expect(panel(page, "Pillars")).toContainText("Where they come from");
  await expect(panel(page, "Calls to action")).toContainText("Visit us");
  await button(page, "Plans").click();
  await button(page, "Morning cups").click();
  await button(page, "Delete the plan").click();
  await button(dialog(page), "Delete").click();
  await expect(page.locator("main")).not.toContainText("Morning cups");
  // What was scheduled stays.
  await button(page, "Upcoming").click();
  await button(page, "30 days").click();
  await expect(page.locator("main")).toContainText("Planned idea 2");
  await button(page, "Autopilot").click();
  await expect(button(page, "New plan")).toHaveCount(0);
});

test("planning: one click, in Arabic on a phone", async ({ open }) => {
  const page = await open("plan-staff", { lang: "ar", ...PHONE });
  await go(page, "/marketing#strategy");
  await page.getByRole("button", { name: /^خطة أسبوعية/ }).click();
  await button(dialog(page), "إنشاء الخطة").click();
  await expect(page.getByRole("heading", { name: "خطة أسبوعية" })).toBeVisible();
  await expect(page.locator("main")).toContainText("4 من 4 منشورات جاهزة", { timeout: 60_000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "screens/plan_phone.png", fullPage: true });
});
