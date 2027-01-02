import { createHmac } from "node:crypto";
import { api, button, expect, field, fill, go, panel, PHONE, remove, row, submit, sure, test, toast } from "./kit.mjs";

test("calls: turn on, greeting, a visitor asks and leaves a number, then a lead", async ({ open }) => {
  const page = await open("web");
  await go(page, "/products");
  await button(page, "Add a product").first().click();
  await submit(page, { Name: "Latte", Price: "80" });
  await go(page, "/call-center");
  await expect(page.getByText("No calls yet.")).toBeVisible();
  await page.getByRole("tab", { name: "Setup" }).click();
  await button(page, "Start taking calls").click();
  const link = page.getByRole("link", { name: /\/call\// });
  const url = await link.getAttribute("href");
  await fill(page, { Greeting: "Hello from the web studio", "About the business": "Open from 9 to 5", Instructions: "Ask for the city", "Number for a person": "+20 111 222 3333" });
  await button(page, "Save").click();
  await toast(page, "Saved.");
  await page.reload();
  await expect(field(page, "Greeting")).toHaveValue("Hello from the web studio");

  const visitor = await open(null);
  await visitor.goto(url);
  const say = async (text, answer) => {
    await visitor.getByLabel("Write instead of speaking").fill(text);
    await button(visitor, "Send").click();
    await expect(visitor.getByText(answer)).toBeVisible();
  };
  await button(visitor, "Start the call").click();
  await expect(visitor.getByText("Hello from the web studio")).toBeVisible();
  await say("How much is the latte?", "Latte costs 80.");
  await say("my name is Omar and my number is +20 100 555 6666", "Thank you Omar, we will call +201005556666.");
  await say("bye", "Goodbye, thank you.");
  await expect(visitor.getByText("The call has ended. Thank you.")).toBeVisible();

  await button(visitor, "Call again").click();
  await say("I want a person", "I will pass you to a person.");
  await expect(visitor.getByRole("link", { name: "+20 111 222 3333" })).toHaveAttribute("href", "tel:+20 111 222 3333");

  await button(visitor, "Call again").click();
  await expect(button(visitor, "End call")).toBeVisible();
  await button(visitor, "End call").click();
  await expect(visitor.getByText("The call has ended. Thank you.")).toBeVisible();

  // Closing the page in the middle ends the call too.
  await button(visitor, "Call again").click();
  await say("my machine is broken", "What is your name and number?");
  await visitor.goto("about:blank");

  await go(page, "/call-center");
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await expect(row(page, "Omar")).toContainText("New lead");
  await expect(row(page, "Asked for a person")).toBeVisible();
  await expect(row(page, "Hung up")).toBeVisible();
  await expect(async () => { await page.reload(); await expect(row(page, "my machine is broken")).toContainText("Answered", { timeout: 2000 }); }).toPass({ timeout: 20_000 });
  await page.getByRole("combobox", { name: "Result" }).selectOption({ label: "New lead" });
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await button(page, "Omar").click();
  await expect(panel(page, "What was said")).toContainText("How much is the latte?");
  await page.getByRole("link", { name: "Open contacts" }).click();
  await expect(button(page, "Add a contact").first()).toBeVisible();
  await expect(row(page, "Omar")).toContainText("+201005556666");
  await go(page, "/support");
  // One from the caller who wanted a person, one from the broken machine.
  await expect(page.locator("tbody tr")).toHaveCount(2);

  await go(page, "/call-center");
  await remove(page, "Delete Omar");
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("tab", { name: "Setup" }).click();
  await button(page, "Stop taking calls").click();
  await sure(page, "Stop taking calls");
  await expect(link).toHaveCount(0);
  visitor.allowed.add(404);
  await visitor.goto(url);
  await expect(visitor.getByText("This page is not available.")).toBeVisible();
});

test("website check: a real page, a second one, and wrong addresses", async ({ open }) => {
  const page = await open("web");
  await go(page, "/website");
  const check = async (address) => {
    await page.getByLabel("Website address").fill(address);
    await button(page, "Check").click();
  };
  page.allowed.add(422);
  await check("nothing-here.invalid");
  await toast(page, "Cannot resolve host");
  // The server must not be used to look inside its own network.
  await check("http://127.0.0.1:4000");
  await toast(page, "private/reserved");
  await check("example.com");
  await expect(panel(page, "What we found")).toContainText("https://example.com", { timeout: 40_000 });
  await expect(panel(page, "What we found")).toContainText("Add a meta description");
  await expect(panel(page, "The business")).toContainText("A site named Example Domain");
  await check("https://example.org");
  await expect(panel(page, "Earlier checks")).toContainText("example.org", { timeout: 40_000 });
  await panel(page, "Earlier checks").getByRole("button", { name: /example\.com/ }).click();
  await expect(panel(page, "What we found")).toContainText("https://example.com");
});

test("pages: write, edit everything, publish, a visitor becomes a lead, take down, delete", async ({ open }) => {
  const page = await open("web");
  await go(page, "/website#pages");
  await button(page, "Create a page").first().click();
  page.allowed.add(422);
  await submit(page, { "Describe the business and what the page is for": "Short" }, { error: "Describe the business in a sentence or two." });
  await submit(page, { "Describe the business and what the page is for": "A coffee roaster for offices" });
  await page.locator("label").filter({ hasText: /^Title/ }).locator("input").fill("Web Coffee");
  await page.locator("label").filter({ hasText: "Line under the title" }).locator("textarea").fill("Roasted today");
  await page.getByLabel("Section title").first().fill("What we roast");
  await page.getByLabel("List, one per line").first().fill("Beans\nMachines\n");
  await button(page, "Remove section").nth(1).click();
  await button(page, "Add a section").click();
  await page.getByLabel("Section title").nth(1).fill("Visit us");
  await page.getByLabel("Section text").nth(1).fill("Every day");
  await page.locator("label").filter({ hasText: "Button text" }).locator("input").fill("Get a sample");
  await button(page, "Publish").click();
  await sure(page, "Publish");
  await toast(page, "Saved.");
  const url = await page.getByRole("link", { name: /\/s\// }).first().getAttribute("href");

  const visitor = await open(null);
  await visitor.goto(url);
  for (const text of ["Web Coffee", "Roasted today", "What we roast", "Machines", "Visit us", "Every day"]) await expect(visitor.getByRole("main").getByText(text, { exact: true }).first()).toBeVisible();
  await expect(visitor.getByText("Downtown")).toHaveCount(0);
  await visitor.getByRole("link", { name: "Get a sample" }).click();
  visitor.allowed.add(422);
  await fill(visitor, { Name: "Visitor One" });
  await button(visitor, "Send").click();
  await expect(visitor.getByText("Write an email or a phone number.")).toBeVisible();
  await fill(visitor, { Phone: "01000000000", Message: "Two kilos" });
  await button(visitor, "Send").click();
  await expect(visitor.getByText("Thank you. We will contact you soon.")).toBeVisible();

  await page.getByLabel("Contact form (answers become leads in Sales)").uncheck();
  await button(page, "Save").click();
  await visitor.reload();
  await expect(visitor.getByRole("heading", { name: "Web Coffee" })).toBeVisible();
  await expect(button(visitor, "Send")).toHaveCount(0);
  await button(page, "Take it down").click();
  await sure(page, "Take it down");
  await expect(button(page, "Publish")).toBeVisible();
  visitor.allowed.add(404);
  await visitor.reload();
  await expect(visitor.getByText("This page is not available.")).toBeVisible();
  await button(page, "Back").click();
  await expect(row(page, "Web Coffee")).toContainText("Draft");
  await button(page, "Web Coffee").click();
  await expect(page.getByLabel("Section title").nth(1)).toHaveValue("Visit us");
  await button(page, "Back").click();
  await remove(page, "Delete Web Coffee");
  await go(page, "/sales#contacts");
  await expect(row(page, "Visitor One")).toContainText("Website");
});

test("google score: tick the profile, measure, and see the parts add up", async ({ open }) => {
  const page = await open("web");
  await go(page, "/google-scoring");
  await page.getByLabel("I own the profile on Google").check();
  await expect(page.getByLabel("Phone number")).toBeEnabled();
  await page.getByLabel("Phone number").check();
  await expect(page.getByLabel("Phone number")).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel("I own the profile on Google")).toBeChecked();
  await expect(page.getByLabel("Phone number")).toBeChecked();
  await go(page, "/reputation-intelligence#reviews");
  await button(page, "Add a review").first().click();
  await submit(page, { "Stars (1–5)": "5", "What they wrote": "Best place" });
  await go(page, "/google-scoring");
  await page.getByLabel("Website address").fill("example.com");
  await button(page, "Measure").click();
  // One review of 5 stars from today that nobody read or answered yet: 35 + 0.4 + 20. One of the ten counted ticks: 10.
  const part = (name) => page.locator("li").filter({ hasText: name });
  await expect(part("Reviews ·")).toContainText("55", { timeout: 40_000 });
  await expect(part("Business Profile ·")).toContainText("10");
  await expect(panel(page, "Fix next")).toContainText("Google profile: 10 photos or more");
  await expect(panel(page, "Fix next")).not.toContainText("Google profile: Phone number");
  await button(page, "Measure").click();
  await expect(page.getByText("Last time:")).toBeVisible({ timeout: 40_000 });

  // The details move the local part, and a weight of zero takes a part out of the sum.
  const details = panel(page, "Business details");
  await button(details, "Edit details").click();
  await submit(page, { "Full address": "12 Nile Street, Cairo", "Phone of the business": "+20 100", "Words people search for": "coffee cairo, beans", "Other sites that list the business": 5, "Weight of reviews": 50, "Weight of the website": 0 });
  await toast(page, "Saved. Count the score again");
  await expect(details).toContainText("12 Nile Street, Cairo");
  await expect(details).toContainText("coffee cairo، beans");
  await button(page, "Count again").click();
  // 100 of 30% + 60 of 25% + 20 of 20% + 50 of 15% + 30 of 10%: 59.5, shown whole.
  await expect(part("Local search ·")).toContainText("60");
  await expect(part("Reviews ·")).toContainText("50%");

  const gaps = panel(page, "Check for gaps");
  await gaps.getByRole("combobox", { name: "What to check" }).selectOption({ label: "Reviews" });
  await button(gaps, "Check now").click();
  await expect(gaps).toContainText("Too few reviews");
  await expect(gaps).not.toContainText("Not on your profile");
  await gaps.getByRole("combobox", { name: "What to check" }).selectOption({ label: "Everything" });
  await button(gaps, "Check now").click();
  await expect(gaps).toContainText("Not on your profile: 10 photos or more");
  await expect(gaps).not.toContainText("Name, address or phone is missing");

  const boost = panel(page, "Boost your score");
  await button(boost, "Suggest tasks").click();
  await toast(page, "2 suggestions added.");
  await expect(boost).toContainText("The reviews part is at 55.4.");
  await button(boost, "Start: Ask ten customers for a review").click();
  await expect(boost).toContainText("Started");
  await button(boost, "Done: Ask ten customers for a review").click();
  await expect(boost).not.toContainText("Ask ten customers for a review");
  await boost.getByRole("combobox", { name: "Show" }).selectOption({ label: "Done" });
  await expect(boost).toContainText("Ask ten customers for a review");
  await expect(panel(page, "Google reviews")).toContainText("5 stars from 1 reviews");
  await page.screenshot({ path: "screens/google_score.png", fullPage: true });

  const phone = await open("web", { lang: "ar", ...PHONE });
  await go(phone, "/google-scoring");
  await expect(panel(phone, "ارفع درجتك")).toContainText("Add photos of the shop");
  await phone.screenshot({ path: "screens/google_score_phone.png", fullPage: true });
  const wide = await phone.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
  expect(Math.max(...wide), "the screen is wider than the phone").toBeLessThanOrEqual(1);
});

test("an ordinary member can look but not publish", async ({ open }) => {
  const page = await open("web-staff");
  await go(page, "/website#pages");
  await expect(page.getByText("No pages yet.")).toBeVisible();
  await expect(button(page, "Create a page")).toHaveCount(0);
  await go(page, "/call-center#setup");
  await expect(page.getByText("An admin can turn calls on.")).toBeVisible();
  await go(page, "/google-scoring");
  await expect(page.getByLabel("I own the profile on Google")).toBeDisabled();
});

test("the page that says whether it fits a business: five questions and a problem", async ({ open }) => {
  const page = await open(null, { ...PHONE, ip: "203.0.113.77" });
  await go(page, "/evaluate");
  for (const [i, choice] of ["Answering customers", "WhatsApp", "Nobody follows up", "Just me", "Save time"].entries()) {
    await expect(page.getByText(`Question ${i + 1} of 5`)).toBeVisible();
    await button(page, choice).click();
    await expect(page.getByText(`our platform can help here. You chose: ${choice}.`)).toBeVisible();
    if (i === 1) {
      await button(page, "Back").click();
      await expect(button(page, "Answering customers")).toHaveAttribute("aria-pressed", "true");
      await button(page, "Next").click();
    }
    await button(page, "Next").click();
  }
  await page.getByLabel("Your problem").fill("I forget who asked for a price");
  await button(page, "How can it help?").click();
  await expect(page.getByText("Our AI agents can keep an eye on this. We remember that customers write a lot.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Create a free account" })).toHaveAttribute("href", "/register");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, "the screen is wider than the phone").toBeLessThanOrEqual(1);
  await page.screenshot({ path: "screens/evaluate_phone.png", fullPage: true });
});

test("telephone: connect the account, an assistant, a number, and a call that Twilio signs", async ({ open }) => {
  const page = await open("web");
  await go(page, "/call-center#setup");
  await expect(page.getByText("Setup is needed: connect your Twilio account first.")).toBeVisible();
  await button(page, "Connect Twilio").click();
  await submit(page, { "Account SID": "AC777", "Auth token": "phone-secret", "Number that calls customers": "+15557770001" });
  await expect(panel(page, "Phone numbers")).toContainText("…C777");
  await button(page, "New assistant").click();
  await submit(page, { Name: "Mona", Greeting: "Hello from the phone" });
  await expect(panel(page, "Phone assistant")).toContainText("Mona");
  page.allowed.add(422);
  await button(page, "Add a number").click();
  await submit(page, { "Phone number": "12" }, { error: "Write the whole number with its country code" });
  await submit(page, { "Phone number": "+1 555 777 0001", Label: "Sales line" });
  await expect(panel(page, "Phone numbers")).toContainText("+15557770001");
  await expect(panel(page, "Phone numbers")).toContainText("Not linked yet");

  const call = async (address, form) => {
    const signature = createHmac("sha1", "phone-secret").update(address + Object.keys(form).sort().map((k) => k + form[k]).join("")).digest("base64");
    const res = await page.request.post(address, { form, headers: { "X-Twilio-Signature": signature } });
    expect(res.status()).toBe(200);
    return res.text();
  };
  const { voice_url, status_url } = await api(page, "GET", "/api/calls/phone");
  const from = { From: "+201077788899", CallSid: "CA777" };
  const xml = await call(voice_url, { ...from, To: "+15557770001" });
  expect(xml).toContain("Hello from the phone");
  const turn = /action="([^"]+)"/.exec(xml)[1];
  expect(await call(turn, { ...from, SpeechResult: "Do you deliver on Friday?" })).toContain("Yes, we deliver every morning.");
  expect(await call(turn, { ...from, SpeechResult: "Goodbye" })).toContain("<Hangup/>");
  await call(status_url, { ...from, CallStatus: "completed", CallDuration: "75" });

  await go(page, "/call-center");
  await expect(row(page, "+201077788899")).toContainText("1:15");
  await expect(row(page, "+201077788899")).toContainText("Happy");
  await button(page, "+201077788899").click();
  await expect(panel(page, "What was said")).toContainText("Do you deliver on Friday?");
  await expect(panel(page, "Summary")).toContainText("Tell them the Friday hours");
  await expect(panel(page, "Summary")).toContainText("Mona");
  await button(page, "Read it again").click();
  await toast(page, "The call was read.");
  await expect(panel(page, "Summary")).toContainText("The caller asked about delivery on Friday.");
  await page.screenshot({ path: "screens/call_phone_detail.png", fullPage: true });

  const phone = await open("web", { ...PHONE, lang: "ar" });
  for (const [place, words] of [["/call-center", "كل المكالمات"], ["/call-center#setup", "مساعد الهاتف"]]) {
    await go(phone, place);
    await expect(phone.getByText(words, { exact: true }).first()).toBeVisible();
    await phone.screenshot({ path: `screens/call_center${place.includes("#") ? "_setup" : ""}_phone.png`, fullPage: true });
    const wide = await phone.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
    expect(Math.max(...wide), `${place} is wider than the phone`).toBeLessThanOrEqual(1);
  }
});
