// Building a site from words to visitors: the plan, the site, changes in words and by hand, publishing, the form, domains.
import { api, button, dialog, expect, field, fill, go, panel, PHONE, remove, submit, sure, test, toast } from "./kit.mjs";

const frame = (page) => page.frameLocator('iframe[title="The site"]');
const fits = async (page, name) => {
  await page.screenshot({ path: `screens/${name}.png`, fullPage: true });
  const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main")].map((e) => e.scrollWidth - e.clientWidth));
  expect(Math.max(...wide), `${name} is wider than the phone`).toBeLessThanOrEqual(1);
};

test("from a description to a published site with visitors", async ({ open }) => {
  const page = await open("site");
  await go(page, "/website#build");
  await expect(button(page, "Plan the site")).toBeDisabled();
  await page.getByLabel("What is the site about?").fill("A coffee roaster for offices in Cairo");
  await page.screenshot({ path: "screens/site_start.png", fullPage: true });
  await button(page, "Plan the site").click();
  await expect(page.getByText("Fresh coffee for offices", { exact: true })).toBeVisible();
  await expect(page.getByText("Pages: 1, sections: 4, pictures: 1. This is an estimate.")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("$");
  await button(page, "Leave out Services or features").click();
  await expect(page.getByText("What we roast")).toHaveCount(0);
  await page.screenshot({ path: "screens/site_plan.png", fullPage: true });
  await button(page, "Approve and build").click();

  const site = frame(page);
  await expect(site.getByRole("heading", { name: "Fresh coffee for your office" })).toBeVisible();
  await expect(site.getByText("House beans")).toHaveCount(0);
  await expect(page.getByRole("log")).toContainText("I built your site");
  // The worker makes the picture, and the screen notices by itself.
  await expect(site.locator("img.pic")).toHaveCount(1, { timeout: 40_000 });
  await expect(button(page, "Undo")).toBeDisabled();

  await page.getByLabel("What to change").fill("Make the title Coffee before nine");
  await page.getByLabel("What to change").press("Enter");
  await expect(site.getByRole("heading", { name: "Coffee before nine" })).toBeVisible();
  await expect(page.getByRole("log")).toContainText("I changed the title.");
  await expect(site.locator("img.pic")).toHaveCount(1);

  await site.locator('[data-el-type="hero"]').click();
  const hero = panel(page, "Opening");
  await fill(hero, { Title: "<script>alert(1)</script> Beans" });
  await button(hero, "Save").click();
  await expect(site.getByRole("heading", { name: "alert(1) Beans", exact: true })).toBeVisible();
  // The one script in there is ours: it tells the editor what was clicked.
  expect(await site.locator("script").evaluateAll((all) => all.filter((s) => s.textContent.includes("alert(1)")).length)).toBe(0);
  await page.screenshot({ path: "screens/site_editor.png", fullPage: true });
  await button(page, "Undo").click();
  await expect(site.getByRole("heading", { name: "Coffee before nine" })).toBeVisible();
  await button(page, "Undo").click();
  await expect(site.getByRole("heading", { name: "Fresh coffee for your office" })).toBeVisible();

  await site.locator('[data-el-type="faq"]').click();
  await button(panel(page, "Questions"), "Hide the section").click();
  await expect(panel(page, "Questions")).toContainText("Visitors do not see this section.");
  await button(page, "Add a section").click();
  await button(page, "Numbers").click();
  await button(panel(page, "Numbers"), "Delete the section").click();
  await expect(panel(page, "Numbers")).toHaveCount(0);
  await button(page, "Add a page").click();
  await submit(page, { "Name of the page": "Menu" });
  await expect(button(page, "Menu")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Move the page earlier").click();
  await expect(button(page, "Move the page earlier")).toBeDisabled();
  await button(page, "Delete the page").click();
  await button(dialog(page), "Delete").click();
  await expect(button(page, "Menu")).toHaveCount(0);
  await button(page, "Colours and font").click();
  await page.getByLabel("Name of the site").fill("Delta Roasters");
  await button(page, "Apply").click();
  await expect(page.getByRole("heading", { name: "Delta Roasters" })).toBeVisible();
  await button(page, "Phone").click();
  await expect(page.locator('iframe[title="The site"]')).toHaveCSS("width", "390px");

  await button(page, "Publish").click();
  await field(dialog(page), "Address of the site").fill("delta-roasters");
  await button(dialog(page), "Publish").click();
  await toast(page, "The site is published.");
  await expect(page.getByRole("link", { name: "Visit" })).toHaveAttribute("href", /\/w\/delta-roasters$/);

  const visitor = await open(null, { ip: "203.0.113.61" });
  const answer = await visitor.goto("/w/delta-roasters");
  expect(answer.headers()["content-security-policy"]).toContain("sandbox");
  await expect(visitor.getByRole("heading", { name: "Fresh coffee for your office" })).toBeVisible();
  await expect(visitor.getByText("Do you deliver?")).toHaveCount(0);
  await visitor.screenshot({ path: "screens/site_live.png", fullPage: true });
  await visitor.locator('input[name="name"]').fill("Site Visitor");
  await visitor.locator('input[name="phone"]').fill("+201000000061");
  await visitor.locator('form button[type="submit"]').click();
  await expect(visitor.getByText("We got your message and will get back to you.")).toBeVisible();
  const leads = await api(page, "GET", "/api/records/contacts");
  expect(leads.data.filter((c) => c.name === "Site Visitor")).toHaveLength(1);

  await go(page, "/website#visitors");
  await expect(page.getByText("Leads and conversions")).toBeVisible();
  await page.screenshot({ path: "screens/site_visitors.png", fullPage: true });

  await go(page, "/website#build");
  await button(page, "Copy Delta Roasters").click();
  await expect(button(page, "Delta Roasters copy")).toBeVisible();
  await remove(page, "Delete Delta Roasters copy");
  await expect(button(page, "Delta Roasters copy")).toHaveCount(0);
  await button(page, "Delta Roasters").click();
  await button(page, "Publishing").click();
  await button(dialog(page), "Take it down").click();
  await sure(page, "Take it down");
  await toast(page, "The site is offline.");
  visitor.allowed.add(404);
  expect((await visitor.goto("/w/delta-roasters")).status()).toBe(404);
});

test("the questions, the templates, and an AI that does not answer", async ({ open }) => {
  const page = await open("site");
  await go(page, "/website#build");
  await button(page, "Look at Restaurant").click();
  await expect(dialog(page).locator("iframe")).toBeVisible();
  await page.screenshot({ path: "screens/site_template.png" });
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await page.getByRole("region", { name: "Templates" }).screenshot({ path: "screens/site_templates.png" });
  await button(page, "Use Restaurant").click();
  await expect(page.getByText("Template: Restaurant")).toBeVisible();
  await button(page, "Without a template").click();

  await button(page, "Answer a few questions instead").click();
  await expect(button(page, "Next")).toBeDisabled();
  await page.getByLabel("Name of the business or the site").fill("Nile Roasters");
  await page.getByLabel("What do you do?").fill("We roast coffee");
  await page.getByText("Restaurant or food", { exact: true }).click();
  await page.getByText("Get enquiries", { exact: true }).click();
  await page.screenshot({ path: "screens/site_wizard.png", fullPage: true });
  await button(page, "Next").click();
  await page.getByText("Simple and clean", { exact: true }).click();
  await page.getByText("Modern", { exact: true }).click();
  await button(page, "Next").click();
  await page.getByText("Prices", { exact: true }).click();
  await button(page, "Next").click();
  await page.getByText("Better", { exact: true }).click();
  await button(page, "Plan the site").click();
  await expect(page.getByText("Opens with Business name: Nile Roasters.")).toBeVisible();
  await button(page, "Change the description").click();

  page.allowed.add(422);
  await page.getByLabel("What is the site about?").fill("AI-BREAKS");
  await button(page, "Build it without a plan").click();
  await toast(page, "The site could not be made right now. Please try again.");
  await expect(page.getByLabel("What is the site about?")).toHaveValue("AI-BREAKS");
});

test("a domain is asked for its proof, and a member only looks", async ({ open }) => {
  const page = await open("site");
  await go(page, "/website#domains");
  await expect(page.getByText(/^Setup needed: the address of the server/)).toBeVisible();
  await page.getByLabel("Website address").fill("printer.local");
  page.allowed.add(422);
  await button(page, "Connect").click();
  await page.getByLabel("Website address").fill("example.org");
  await button(page, "Connect").click();
  const box = panel(page, "example.org");
  await expect(box).toContainText("maya-site-verify=");
  await button(page, "Verify example.org").click();
  await toast(page, "The proof was not found yet.");
  await expect(box).toContainText("Not verified yet");
  await page.screenshot({ path: "screens/site_domains.png", fullPage: true });
  await remove(page, "Delete example.org");
  await expect(page.getByText("No domains are connected.")).toBeVisible();

  const staff = await open("site-staff");
  await go(staff, "/website#build");
  await expect(button(staff, "Plan the site")).toHaveCount(0);
  await go(staff, "/website#domains");
  await expect(button(staff, "Connect")).toHaveCount(0);
});

test("in Arabic on a phone", async ({ open }) => {
  const page = await open("site", { ...PHONE, lang: "ar" });
  await go(page, "/website#build");
  await page.getByLabel("عن ماذا هذا الموقع؟").fill("محمصة قهوة للمكاتب في القاهرة");
  await fits(page, "site_phone_start");
  await button(page, "خطّط الموقع").click();
  await expect(page.getByText("قهوة طازجة للمكاتب", { exact: true })).toBeVisible();
  await fits(page, "site_phone_plan");
  await page.getByLabel("أنشئ صورًا للموقع أيضًا").uncheck();
  await button(page, "موافق، ابنِ الموقع").click();
  const site = page.frameLocator('iframe[title="الموقع"]');
  await expect(site.getByRole("heading", { name: "قهوة طازجة لمكتبك" })).toBeVisible();
  await expect(site.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(button(page, "أنشئ الصور الناقصة (1)")).toBeVisible();
  await site.locator('[data-el-type="contact"]').click();
  await expect(panel(page, "نموذج التواصل")).toBeVisible();
  await fits(page, "site_phone_editor");
  await button(page, "نشر").click();
  await fits(page, "site_phone_publish");
  await button(dialog(page), "نشر").click();
  const url = await page.getByRole("link", { name: "زيارة" }).getAttribute("href");
  const visitor = await open(null, { ...PHONE, lang: "ar", ip: "203.0.113.62" });
  await visitor.goto(url);
  await expect(visitor.getByRole("heading", { name: "قهوة طازجة لمكتبك" })).toBeVisible();
  await fits(visitor, "site_phone_live");
});
