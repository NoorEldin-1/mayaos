// The person's own account: the second step at sign-in, devices, the password, notifications, and a small screen in Arabic.
import { createHmac } from "node:crypto";
import { button, dialog, expect, field, fill, go, panel, PHONE, submit, sure, test, toast } from "./kit.mjs";

const ABC = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const nowStep = () => Math.floor(Date.now() / 30_000);
/** What an authenticator app shows for a half minute. */
function codeOf(secret, step) {
  const bits = [...secret].map((c) => ABC.indexOf(c).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(step));
  const mac = createHmac("sha1", key).update(message).digest();
  const at = mac[19] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const signIn = async (page, password = "correct-horse") => {
  await page.goto("/login?intended=%2Fsales");
  await page.fill('input[name="email"]', "safe@example.com");
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
};

test("two steps: turn on, sign in with a code and a recovery code, turn off", async ({ open }) => {
  const page = await open("safe");
  await go(page, "/profile?section=security");
  const box = panel(page, "Two-factor authentication");
  await button(box, "Turn on").click();
  await expect(box.getByAltText("QR code for your authenticator app")).toBeVisible();
  const secret = (await box.locator("code[data-key]").innerText()).trim();
  page.allowed.add(422);
  await field(box, "Code").fill("000000");
  await button(box, "Confirm").click();
  await expect(box).toContainText("The provided two-factor code was invalid.");
  const step = nowStep();
  await field(box, "Code").fill(codeOf(secret, step));
  await button(box, "Confirm").click();
  const codes = box.getByRole("list", { name: "Recovery codes" }).getByRole("listitem");
  await expect(codes).toHaveCount(8);
  const spare = await codes.first().innerText();
  await button(box, "I saved them").click();
  await expect(codes).toHaveCount(0);

  const visitor = await open(null, { ip: "10.9.0.51" });
  await signIn(visitor);
  await visitor.waitForURL("**/two-factor-challenge**");
  visitor.allowed.add(422);
  await field(visitor, "Code").fill(codeOf(secret, step));
  await button(visitor, "Verify").click();
  await expect(visitor.getByText("The provided two-factor code was invalid.")).toBeVisible();
  await field(visitor, "Code").fill(codeOf(secret, step + 1));
  await button(visitor, "Verify").click();
  // They end where they were heading before signing in.
  await visitor.waitForURL("**/sales");

  const second = await open(null, { ip: "10.9.0.52" });
  await signIn(second);
  await second.waitForURL("**/two-factor-challenge**");
  await button(second, "Use a recovery code").click();
  await field(second, "Recovery code").fill(spare);
  await button(second, "Verify").click();
  await second.waitForURL("**/sales");

  await go(page, "/profile?section=security");
  const devices = panel(page, "Devices where you are signed in").getByRole("listitem");
  await expect(devices.filter({ hasText: "This device" })).toHaveCount(1);
  await button(page, "Sign out the others").click();
  await sure(page, "Sign out the others");
  await expect(devices).toHaveCount(1);
  for (const gone of [visitor, second]) {
    gone.allowed.add(401);
    await go(gone, "/sales");
    await gone.waitForURL("**/login**");
  }

  await button(box, "Turn off").click();
  await submit(page, { "Your password": "nope" }, { error: "Password is incorrect." });
  await submit(page, { "Your password": "correct-horse" });
  await expect(button(box, "Turn on")).toBeVisible();
});

test("nobody reaches the second step without the first", async ({ open }) => {
  const page = await open(null);
  await page.goto("/two-factor-challenge");
  await page.waitForURL("**/login");
});

test("profile: name, picture, and an email that needs the password", async ({ open }) => {
  const page = await open("safe");
  await go(page, "/profile");
  await fill(page.locator("main"), { "Full name": "Salma Safe" });
  await expect(field(page, "Current password")).toHaveCount(0);
  await button(page, "Save").click();
  await toast(page, "Profile saved successfully.");
  await expect(page.getByRole("banner").getByText("Salma Safe")).toBeVisible();

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.getByLabel("Choose a picture").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png });
  await expect(page.getByAltText("Your picture")).toBeVisible();
  await button(page, "Remove").click();
  await sure(page, "Remove");
  await expect(page.getByAltText("Your picture")).toHaveCount(0);

  page.allowed.add(422);
  await fill(page.locator("main"), { "Email address": "safe-new@example.com", "Current password": "nope" });
  await button(page, "Save").click();
  await expect(page.getByText("Current password is incorrect.")).toBeVisible();
  await go(page, "/profile");
  await expect(field(page, "Email address")).toHaveValue("safe@example.com");
  await button(page, "Delete account").click();
  await submit(page, { "Your current password": "correct-horse", "Type DELETE to confirm": "delete" }, { error: "Type DELETE in capital letters." });
  await button(dialog(page), "Cancel").click();
  await button(dialog(page), "Discard").click();
});

test("password: the rules light up, and the switches of notifications stay", async ({ open }) => {
  const page = await open("safe");
  await go(page, "/profile#password");
  const box = panel(page, "Password & Security");
  const rules = box.getByRole("list", { name: "Password rules" });
  await fill(box, { "New password": "short" });
  await expect(rules.locator('[data-done="true"]')).toHaveCount(0);
  page.allowed.add(422);
  await fill(box, { "Current password": "correct-horse", "Confirm new password": "short" });
  await button(box, "Update password").click();
  await expect(box).toContainText("at least 12 characters");
  await fill(box, { "New password": "Fresh-horse-12" });
  await expect(rules.locator('[data-done="true"]')).toHaveCount(4);
  await button(box, "Update password").click();
  await expect(box).toContainText("The two passwords are not the same.");
  for (const [current, next] of [["correct-horse", "Fresh-horse-12"], ["Fresh-horse-12", "Fresh-horse-13"]]) {
    await fill(box, { "Current password": current, "New password": next, "Confirm new password": next });
    await button(box, "Update password").click();
    await toast(page, "Password updated.");
    await expect(field(box, "Current password")).toHaveValue("");
  }

  await page.getByRole("tab", { name: "Notifications" }).click();
  await expect(page).toHaveURL(/section=notifications/);
  await page.getByRole("checkbox", { name: /Weekly digest/ }).uncheck();
  await button(page, "Save").click();
  await toast(page, "Notification preferences saved.");
  await go(page, "/settings#notifications");
  await expect(page.getByRole("checkbox", { name: /Weekly digest/ })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: /New sign-ins/ })).toBeChecked();
});

test("on a phone in Arabic every part fits", async ({ open }) => {
  const page = await open("safe-staff", { ...PHONE, lang: "ar" });
  for (const part of ["profile", "subscription", "workspace", "notifications", "security"]) {
    await go(page, `/profile?section=${part}`);
    await expect(page.getByRole("tab", { selected: true })).toBeVisible();
    await expect(page.locator("main section").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
  await button(page, "تفعيل").click();
  await expect(page.getByAltText("رمز QR لتطبيق المصادقة")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await button(page, "إلغاء الإعداد").click();
  await expect(button(page, "تفعيل")).toBeVisible();
});
