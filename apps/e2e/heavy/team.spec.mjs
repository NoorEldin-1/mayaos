// The team: invite, join by link, change a role, pause a seat and give it back.
import { button, dialog, expect, field, fill, go, PHONE, submit, sure, test, toast } from "./kit.mjs";

const person = (page, name) => page.locator("main li").filter({ hasText: name });

test("invite somebody, who joins with the link and is paused and resumed", async ({ open }) => {
  const page = await open("squad");
  await go(page, "/settings#team");
  await fill(page.locator("main"), { Email: "newbie@example.com", Role: "Manager" });
  await button(page, "Send invitation").click();
  const status = page.getByRole("status").filter({ hasText: "send this link yourself" });
  const link = await status.getByRole("link").getAttribute("href");
  await expect(person(page, "newbie@example.com")).toContainText("Manager");

  const visitor = await open(null, { ip: "10.9.0.44" });
  await visitor.goto(link);
  await field(visitor, "Your name").fill("Nour Newbie");
  await field(visitor, "Create a password").fill("Strong-pass-12");
  await visitor.locator('input[name="password_confirmation"]').fill("Strong-pass-13");
  await button(visitor, "Accept invitation").click();
  await expect(visitor.getByText("The two passwords are not the same.")).toBeVisible();
  await visitor.locator('input[name="password_confirmation"]').fill("Strong-pass-12");
  await button(visitor, "Accept invitation").click();
  await visitor.waitForURL("**/dashboard");

  // Whatever their open page asks for meanwhile is refused, which is the point.
  visitor.allowed.add(403);
  await go(page, "/settings#team");
  await page.getByLabel("Role of Nour Newbie").selectOption({ label: "Agent" });
  await sure(page, "Change the role");
  await toast(page, "Role changed.");
  await button(page, "Pause Nour Newbie").click();
  await submit(page, { Reason: "Long leave" });
  await expect(person(page, "Nour Newbie")).toContainText("Paused");
  await expect(person(page, "Nour Newbie")).toContainText("Long leave");

  await go(visitor, "/sales");
  await expect(visitor.getByRole("heading", { name: "Your seat is paused" })).toBeVisible();
  await button(page, "Resume Nour Newbie").click();
  await expect(person(page, "Nour Newbie")).toContainText("Active");
  await go(visitor, "/sales");
  await expect(visitor.getByRole("heading", { name: "Sales CRM" })).toBeVisible();
  await expect(visitor.getByRole("heading", { name: "Your seat is paused" })).toHaveCount(0);

  // Their page may still be asking for something when they lose the workspace.
  visitor.allowed.add(422);
  await button(page, "Remove Nour Newbie").click();
  await button(dialog(page), "Remove").click();
  await expect(person(page, "Nour Newbie")).toHaveCount(0);
});

test("an agent sees the team and changes nothing", async ({ open }) => {
  const page = await open("squad-staff", PHONE);
  await go(page, "/settings#team");
  await expect(person(page, "Admin squad")).toContainText("Admin");
  await expect(button(page, "Send invitation")).toHaveCount(0);
  await expect(page.getByLabel("Role of Admin squad")).toHaveCount(0);
});
