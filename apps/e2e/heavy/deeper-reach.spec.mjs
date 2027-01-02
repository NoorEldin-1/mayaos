import { api, button, expect, fill, go, kpi, panel, row, submit, sure, test, toast } from "./kit.mjs";

test("call page: hours, a booking, a call back, and a booking by voice", async ({ open }) => {
  const page = await open("line");
  await go(page, "/call-center#setup");
  await button(page, "Start taking calls").click();
  const box = panel(page, "Opening hours and booking");
  await box.getByLabel("Booking").selectOption({ label: "Appointments of 60 minutes" });
  await button(box, "Save the hours").click();
  await toast(page, "Saved.");
  const { slug } = await api(page, "GET", "/api/business-settings");
  const phone = await open(null, { ip: "203.0.113.40", viewport: { width: 360, height: 640 }, isMobile: true });
  await phone.goto(`/call/${slug}`);
  await button(phone, "Book an appointment").click();
  const times = phone.getByRole("group", { name: "Free times" }).getByRole("button");
  await phone.getByLabel("Day", { exact: true }).selectOption({ index: 1 });
  const all = await times.count();
  await times.nth(1).click();
  await fill(phone, { Name: "Sara Adel", Phone: "+20 100 222 3333", "What is it about?": "Tasting" });
  await phone.screenshot({ path: "screens/deep_booking_phone.png", fullPage: true });
  await button(phone, "Book").click();
  await expect(phone.getByText(/^Booked for/)).toBeVisible();
  await phone.reload();
  await button(phone, "Book an appointment").click();
  await phone.getByLabel("Day", { exact: true }).selectOption({ index: 1 });
  await expect(times).toHaveCount(all - 1);
  await button(phone, "Call me back").click();
  await fill(phone, { Name: "Omar Ali", Phone: "+20 100 444 5555" });
  await button(phone, "Send my number").click();
  await expect(phone.getByText("We have your number and will call you.")).toBeVisible();

  // The assistant books too, from the times it was given.
  const visitor = await open(null, { ip: "203.0.113.41" });
  await visitor.goto(`/call/${slug}`);
  await button(visitor, "Start the call").click();
  const say = async (text, answer) => {
    await visitor.getByLabel("Write instead of speaking").fill(text);
    await button(visitor, "Send").click();
    await expect(visitor.getByText(answer)).toBeVisible();
  };
  await say("Can I book?", "What is your name and phone number, so I can confirm");
  await say("book it, my name is Laila and my number is +20 100 777 8888", /^Your appointment is booked for .+ at \d\d:00\. Is there/);
  await say("bye", "Goodbye, thank you.");

  await go(page, "/call-center#appointments");
  await expect(row(page, "Sara Adel")).toContainText("Tasting");
  await expect(row(page, "Laila")).toContainText("Booked");
  await page.screenshot({ path: "screens/deep_appointments.png", fullPage: true });
  await go(page, "/time#tasks");
  await expect(row(page, "Omar Ali · +20 100 444 5555")).toBeVisible();
  await go(page, "/call-center#insights");
  await expect(kpi(page, "Appointments ahead")).toContainText("2");
  await expect(panel(page, "How calls end")).toContainText("Call back");
  await expect(panel(page, "Questions it could not answer")).toContainText("Do you open on Friday?");
  await button(page, "Answer Do you open on Friday?").click();
  await submit(page, { Answer: "Yes, from ten." });
  await page.screenshot({ path: "screens/deep_call_insights.png", fullPage: true });

  // Closed on every day: no call, only a number to leave.
  await go(page, "/call-center#setup");
  await box.getByLabel("Answers day and night").uncheck();
  for (const name of ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"]) await box.getByLabel(name, { exact: true }).uncheck();
  await button(box, "Save the hours").click();
  await toast(page, "Saved.");
  await page.screenshot({ path: "screens/deep_call_setup.png", fullPage: true });
  await phone.reload();
  await expect(phone.getByText("We are closed now. Leave your number")).toBeVisible();
  await expect(button(phone, "Start the call")).toHaveCount(0);
});

test("page: colour, questions, catalog, search description, numbers, copy", async ({ open }) => {
  const page = await open("line");
  await go(page, "/website#pages");
  await api(page, "POST", "/api/records/products", { name: "House beans", price: 80 });
  await button(page, "Create a page").first().click();
  await submit(page, { "Describe the business and what the page is for": "A coffee roaster for offices" });
  await button(page, "Add a question").click();
  await page.getByLabel("Question 1", { exact: true }).fill("Do you deliver?");
  await page.getByLabel("Answer 1", { exact: true }).fill("Every morning.");
  await page.getByLabel("Show my catalog with prices").check();
  await button(page, "Green").click();
  await page.getByLabel(/^Description for search engines/).fill("Fresh coffee for offices in Cairo, roasted every morning.");
  await button(page, "Publish").click();
  await sure(page, "Publish");
  await toast(page, "Saved.");
  const saved = (await api(page, "GET", "/api/records/pages")).data[0];
  const visitor = await open(null, { ip: "203.0.113.42" });
  const html = await (await visitor.request.get(`/s/${saved.slug}`)).text();
  expect(html).toContain("roasted every morning.");
  await visitor.goto(`/s/${saved.slug}`);
  await expect(visitor.getByText("EGP 80")).toBeVisible();
  await visitor.getByText("Do you deliver?").click();
  await expect(visitor.getByText("Every morning.")).toBeVisible();
  await visitor.screenshot({ path: "screens/deep_site.png", fullPage: true });
  await fill(visitor, { Name: "Visitor", Phone: "0100000000" });
  await button(visitor, "Send").click();
  await expect(visitor.getByText("Thank you. We will contact you soon.")).toBeVisible();
  await button(page, "Back").click();
  await page.reload();
  await button(page, `Copy ${saved.title}`).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await page.locator("tbody tr", { hasText: "Published" }).getByRole("button", { name: saved.title, exact: true }).click();
  await expect(panel(page, "How it does")).toContainText("100%");
  await page.screenshot({ path: "screens/deep_page_editor.png", fullPage: true });
});

test("watching a website", async ({ open }) => {
  const page = await open("line");
  await go(page, "/website#watch");
  await page.getByLabel("Website address").fill("example.com");
  await button(page, "Watch").click();
  await expect(panel(page, "example.com")).toContainText("Works", { timeout: 40_000 });
  await button(page, "Check now").click();
  await expect(button(page, "Check now")).toBeEnabled({ timeout: 40_000 });
  await page.screenshot({ path: "screens/deep_watch.png", fullPage: true });
  await button(page, "Stop watching example.com").click();
  await sure(page, "Stop watching");
  await expect(page.getByText("No website is watched yet.")).toBeVisible();
});

test("asking for reviews: the page, a complaint, and the direct opinion", async ({ open }) => {
  const page = await open("line");
  await go(page, "/reputation-intelligence#ask");
  await fill(panel(page, "Where people can rate you"), { Google: "https://g.page/r/abc/review" });
  await button(panel(page, "Where people can rate you"), "Save").click();
  await toast(page, "Saved.");
  await button(page, "Open the page").click();
  await expect(page.getByRole("link", { name: /\/review\// })).toBeVisible();
  const { slug } = await api(page, "GET", "/api/business-settings");
  const phone = await open(null, { ip: "203.0.113.43", viewport: { width: 360, height: 640 }, isMobile: true, lang: "ar" });
  await phone.goto(`/review/${slug}`);
  await expect(phone.getByRole("link", { name: "قيّمنا على جوجل" })).toHaveAttribute("href", "https://g.page/r/abc/review");
  await button(phone, "1 من 5").click();
  await phone.getByLabel("ماذا حدث؟").fill("القهوة وصلت باردة");
  await phone.screenshot({ path: "screens/deep_review_phone.png", fullPage: true });
  await button(phone, "إرسال").click();
  await expect(phone.getByText("شكرًا على رأيك.")).toBeVisible();
  // The links stay for the unhappy one too.
  await expect(phone.getByRole("link", { name: "قيّمنا على جوجل" })).toBeVisible();
  await go(page, "/reputation-intelligence#reviews");
  await expect(row(page, "القهوة وصلت باردة")).toContainText("Your review page");
  await go(page, "/support");
  await expect(row(page, "القهوة وصلت باردة")).toContainText("High");
});

test("google: tasks from the plan, posts, business data, competitors", async ({ open }) => {
  const page = await open("line");
  await go(page, "/google-scoring");
  await page.getByLabel("Website address").fill("example.com");
  await button(page, "Measure").click();
  await button(page, "Make them tasks").click({ timeout: 40_000 });
  await toast(page, "tasks added to Time Management");
  await button(page, "Make them tasks").click();
  await toast(page, "All of them are already tasks.");
  await go(page, "/google-scoring#tools");
  await button(page, "Write three posts").click();
  await expect(button(page, "Copy post 3")).toBeVisible();
  const data = panel(page, "Business data for Google (schema)");
  await fill(data, { "Kind of business": "Café", City: "Cairo </script>", Phone: "+20 100" });
  await button(data, "Save").click();
  await expect(data.locator("pre")).toContainText('"addressLocality": "Cairo \\u003c/script>"');
  await page.screenshot({ path: "screens/deep_google_tools.png", fullPage: true });
  await go(page, "/google-scoring#competitors");
  await button(page, "Add a competitor").first().click();
  await submit(page, { Name: "Delta Coffee", Website: "https://example.org", "Stars on Google": 4.2, "Number of reviews": 310 });
  await button(page, "Check the website of Delta Coffee").click();
  await expect(row(page, "Delta Coffee")).toContainText("/100", { timeout: 40_000 });
  await page.screenshot({ path: "screens/deep_competitors.png", fullPage: true });
});
