// The marketing page: what was published, campaigns, emails to customers and reports.
import { api, BASE, button, day, dialog, expect, field, fill, go, kpi, panel, PHONE, remove, row, submit, sure, test, toast, offers } from "./kit.mjs";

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
  await button(page, "Sent from here").click();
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
  await expect(audience).toContainText("1 person will get it");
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
  await sure(page, "Stop sharing");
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
  await sure(page, "Publish now");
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

test("ads: a campaign from the idea to a draft with three ads of the AI", async ({ open }) => {
  const page = await open("plan");
  page.allowed.add(422);
  await go(page, "/marketing#ads");
  const main = page.locator("main");
  await expect(main).toContainText("No Meta ad account is connected");
  await button(main, "New ad campaign").first().click();
  await button(main, "Next: ad set").click();
  await expect(main).toContainText("This field is required.");
  await fill(main, { "Name of the campaign or product": "Morning beans", Goal: "Sales", Priority: "High" });
  await button(main, "Next: ad set").click();
  await button(main, "Next: ads").click();
  await expect(main).toContainText("Enter a budget above zero.");
  await fill(main, { "Daily budget": 50, "First day": day(1), "Last day": day(-1) });
  await expect(main).toContainText("The last day is before the first.");
  await fill(main, { "Last day": day(7), Gender: "Women", "Age from": "25" });
  await expect(main).toContainText("in 7 days");
  const countries = page.getByRole("combobox", { name: "Countries" });
  await countries.fill("egy");
  await countries.press("Enter");
  await countries.fill("SA");
  await page.getByRole("option", { name: /Saudi/ }).click();
  await expect(button(main, "Remove Egypt")).toBeVisible();
  await countries.press("Backspace");
  await expect(button(main, "Remove Saudi Arabia")).toHaveCount(0);
  await page.screenshot({ path: "screens/ads_audience.png", fullPage: true });
  await button(main, "Next: ads").click();
  await expect(button(main, "Write 3 ads")).toBeDisabled();
  await fill(main, { "What is the campaign about?": "Fresh beans every morning", Button: "Shop now", "Web address": "example.com" });
  await button(main, "Next: review").click();
  await expect(main).toContainText("Enter a full web address.");
  await expect(main).toContainText("All three ads need a headline, a text and a picture.");
  await fill(main, { "Web address": "https://example.com/beans" });
  await button(main, "Write 3 ads").click();
  const second = page.getByRole("region", { name: "Ad 2", exact: true });
  await expect(field(second, "Headline")).toHaveValue("Ad idea 2", { timeout: 60_000 });
  await expect(second.getByRole("img", { name: "Picture of ad 2" })).toBeVisible();
  await field(second, "Headline").fill("Changed by a person");
  await page.screenshot({ path: "screens/ads_wizard.png", fullPage: true });
  await button(main, "Next: review").click();
  await expect(main).toContainText("Changed by a person");
  await expect(main).toContainText("Egypt");
  await page.screenshot({ path: "screens/ads_review.png", fullPage: true });
  await button(main, "Create as a draft").click();
  await toast(page, "Saved as a draft");
  const line = row(page, "Morning beans").first();
  await expect(line).toContainText("Draft");
  await page.screenshot({ path: "screens/ads_board.png", fullPage: true });
  await button(line, "Launch").click();
  await expect(dialog(page)).toContainText("real money");
  await button(dialog(page), "Start").click();
  await expect(dialog(page)).toContainText("Connect a Meta account first");
  await page.keyboard.press("Escape");
  await button(line, "Morning beans").click();
  await button(row(page, "Morning beans — Ad set").first(), "Budget and dates").click();
  await submit(page, { "Daily budget": 65 });
  await expect(row(page, "Morning beans — Ad set").first()).toContainText("65");
  await button(row(page, "Morning beans — Ad set").first(), "Morning beans — Ad set").click();
  await expect(row(page, "Morning beans")).toHaveCount(3);
  await button(row(page, "Ad idea 1").first(), "Edit the ad").click();
  await submit(page, { Headline: "Best beans" });
  await button(row(page, "Best beans").first(), "Best beans").click();
  await expect(dialog(page)).toContainText("Reason 1 to try Morning beans");
  await page.keyboard.press("Escape");
  await button(page, "All campaigns").click();
  await button(row(page, "Morning beans").first(), "Archive").click();
  await button(dialog(page), "Archive").click();
  await expect(main).toContainText("Every campaign is archived.");
  await button(page, "Show archived (1)").click();
  await button(row(page, "Morning beans").first(), "Delete").click();
  await button(dialog(page), "Delete").click();
  await expect(main).toContainText("No ad campaigns yet.");
});

test("ads: a campaign written by hand, in Arabic on a phone", async ({ open }) => {
  const page = await open("plan-staff", { lang: "ar", ...PHONE });
  await go(page, "/marketing#ads");
  const main = page.locator("main");
  const flat = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await button(main, "حملة إعلانية جديدة").first().click();
  await fill(main, { "اسم الحملة أو المنتج": "بن الصباح" });
  await flat();
  await button(main, "التالي: المجموعة الإعلانية").click();
  await fill(main, { "الميزانية اليومية": 30, "أول يوم": day(1), "آخر يوم": day(3) });
  const countries = page.getByRole("combobox", { name: "الدول" });
  await countries.fill("مصر");
  await countries.press("Enter");
  await flat();
  await page.screenshot({ path: "screens/ads_phone_audience.png", fullPage: true });
  await button(main, "التالي: الإعلانات").click();
  await fill(main, { "عمّ تتحدث الحملة؟": "بن طازج", "إلى أين تذهب النقرات؟": "صفحتي على فيسبوك", الزر: "تسوق الآن" });
  await page.getByRole("radio", { name: /أكتبها بنفسي/ }).check();
  for (const n of [1, 2, 3]) {
    const ad = page.getByRole("region", { name: `إعلان ${n}`, exact: true });
    await fill(ad, { العنوان: `عنوان ${n}`, النص: `نص ${n}` });
    await ad.locator('input[type="file"]').setInputFiles({ name: `ad${n}.png`, mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64") });
    await expect(ad.getByRole("img", { name: `صورة الإعلان ${n}` })).toBeVisible();
  }
  await flat();
  await button(main, "التالي: المراجعة").click();
  await button(main, "إنشاء كمسودة").click();
  await expect(row(page, "بن الصباح").first()).toContainText("مسودة");
  await flat();
  await page.screenshot({ path: "screens/ads_phone.png", fullPage: true });
});

/** The network of the page is played here: the server never asks a real one. */
const LIVE = {
  list_feed: ({ platform }) => platform !== "facebook" ? { status: "ok", platform, supported: false, message: "Reading LinkedIn posts isn’t available via their API (your access is publish-only).", posts: [], canModerate: false } : {
    status: "ok", platform, supported: true, canModerate: true, canReadNames: false, page: { id: "77", name: "The Shop", picture: null },
    posts: [{ id: "77_1", text: "Fresh beans are in. Come by this week and taste them before everybody else does.", imageUrl: null, permalink: "https://example.com/1", createdAt: "2026-12-01T10:00:00Z", likeCount: 12, commentCount: 2, shareCount: 1 }, { id: "77_2", text: "", imageUrl: null, permalink: null, createdAt: "2026-11-30T10:00:00Z", likeCount: 0, commentCount: 0, shareCount: 0 }],
  },
  list_post_comments: () => ({
    status: "ok", canModerate: true, canReadNames: false, page: { id: "77", name: "The Shop", picture: null },
    comments: [{ id: "1_1", text: "How much is a bag?", author: "Mona", createdAt: "2026-12-01T11:00:00Z", likeCount: 1, fromPage: false, hidden: false, replies: [{ id: "1_2", text: "We will tell you soon", author: "The Shop", createdAt: "2026-12-01T12:00:00Z", likeCount: 0, fromPage: true, hidden: false, replies: [] }] }, { id: "1_3", text: "Spam", author: null, createdAt: "2026-12-01T13:00:00Z", likeCount: 0, fromPage: false, hidden: false, replies: [] }],
  }),
  reply_comment: ({ comment_id, message }) => ({ status: "ok", parent_id: comment_id, comment_id: "1_9", page: { id: "77", name: "The Shop", picture: null }, comment: { id: "1_9", text: message, author: "The Shop", createdAt: "2026-12-02T10:00:00Z", likeCount: 0, fromPage: true, hidden: false, replies: [] } }),
  hide_comment: ({ hidden }) => ({ status: "ok", hidden }), like_comment: () => ({ status: "ok" }), delete_comment: () => ({ status: "ok" }), edit_page_post: () => ({ status: "ok" }), delete_page_post: () => ({ status: "ok" }),
};
async function live(page) {
  const asked = [];
  await page.route("**/api/app/marketing/run", (route) => {
    const { action, input } = route.request().postDataJSON();
    asked.push([action, input]);
    return LIVE[action] ? route.fulfill({ json: LIVE[action](input) }) : route.continue();
  });
  return asked;
}

test("live feed: comments, a suggested reply, a lead for Sales, hiding and deleting", async ({ open }) => {
  const page = await open("market");
  const asked = await live(page);
  await go(page, "/marketing#timeline");
  const card = page.getByRole("article").first();
  await expect(card).toContainText("Fresh beans are in");
  await expect(page.getByRole("article")).toHaveCount(2);
  await expect(page.getByRole("note")).toContainText("hides the names");
  await button(card, "Comments").click();
  const mona = card.locator("li").filter({ hasText: "How much is a bag?" }).first();
  await button(mona, "Suggest a reply").click();
  const reply = field(mona, "Write a reply");
  await expect(reply).toHaveValue("It is ten pounds. Come and see us!");
  await expect(mona).toContainText("May want to buy");
  await page.screenshot({ path: "screens/feed_live.png", fullPage: true });
  await button(mona, "Add to Sales").click();
  await submit(page, { Phone: "+201000000077" });
  await toast(page, "Added to Sales");
  await reply.fill("Ten pounds a bag.");
  await button(mona, "Send the reply").click();
  await toast(page, "The reply is out");
  await expect(mona.locator("ul li").last()).toContainText("Ten pounds a bag.");
  await expect(card).toContainText("3 comments");
  const spam = card.locator("li").filter({ hasText: "Spam" });
  await expect(spam).toContainText("Facebook user");
  await button(spam, "Hide").click();
  await expect(spam).toContainText("Hidden");
  await button(spam, "Show again").click();
  await expect(button(spam, "Hide")).toBeVisible();
  await button(spam, "Delete the comment").click();
  await button(dialog(page), "Delete").click();
  await expect(card.getByText("Spam", { exact: true })).toHaveCount(0);
  expect(asked.find(([a]) => a === "reply_comment")[1]).toMatchObject({ comment_id: "1_1", message: "Ten pounds a bag." });
  expect(asked.find(([a]) => a === "hide_comment")[1]).toMatchObject({ comment_id: "1_3", hidden: true, post_id: "77_1" });
  await button(card, "Edit").click();
  await submit(page, { Text: "Better words" });
  expect(asked.some(([a, i]) => a === "edit_page_post" && i.message === "Better words")).toBe(true);
  await button(page, "LinkedIn").click();
  await expect(page.locator("main")).toContainText("publish-only");
});

test("emails: a ready text, a group of customers, one address", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#email");
  await button(page, "New email").click();
  await button(page, "Flash sale").click();
  await expect(field(page, "Subject")).toHaveValue(/off until/);
  await button(page, "Welcome").click();
  await button(dialog(page), "Replace").click();
  await expect(field(page, "Subject")).toHaveValue(/^Welcome to/);
  const to = field(page, "Send to");
  await offers(to, 6);
  await to.selectOption("one");
  await expect(button(page, "Save draft")).toBeDisabled();
  await field(page, "Email address").fill("one@example.com");
  await expect(panel(page, "Who gets it")).toContainText("1 person will get it");
  await button(page, "Save draft").click();
  await expect(row(page, "Welcome")).toHaveCount(1);
  await row(page, "Welcome").getByText("Welcome", { exact: true }).first().click();
  await expect(field(page, "Email address")).toHaveValue("one@example.com");
});

test("numbers: one post, the whole period, notifications, a phone in Arabic", async ({ open }) => {
  const page = await open("market");
  await go(page, "/marketing#content?state=PUBLISHED");
  await button(post(page, "Market post 1").first(), "Numbers of the post").click();
  await expect(dialog(page)).toContainText("Reach");
  await go(page, "/marketing#overview");
  await expect(panel(page, "Posts by state")).toContainText("Published");
  await expect(panel(page, "What happened last").locator("li").first()).toBeVisible();
  await page.screenshot({ path: "screens/marketing_overview.png", fullPage: true });
  await go(page, "/marketing#analytics");
  await expect(panel(page, "How the posts did")).toBeVisible();
  await expect(button(page, "Read the numbers now")).toBeVisible();
  await go(page, "/marketing#notifications");
  await button(page, "Comments").click();
  await expect(button(page, "Comments")).toHaveAttribute("aria-pressed", "true");
  const phone = await open("market", { lang: "ar", ...PHONE });
  await live(phone);
  for (const [place, name] of [["timeline", "feed_phone"], ["overview", "marketing_overview_phone"], ["analytics", "analytics_phone"]]) {
    await go(phone, `/marketing#${place}`);
    if (place === "timeline") {
      await button(phone.getByRole("article").first(), "التعليقات").click();
      await expect(phone.getByRole("article").first()).toContainText("How much is a bag?");
    } else await expect(panel(phone, "أفضل المنشورات")).toBeVisible();
    expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await phone.screenshot({ path: `screens/${name}.png`, fullPage: true });
  }
});
