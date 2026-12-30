// The command center, and talking with the agent instead of typing.
import { api, button, dialog, expect, go, kpi, panel, PHONE, row, test, toast } from "./kit.mjs";

const HEARD = "We agreed to deliver the order on Sunday.";

/** A microphone that is quiet until the test speaks: window.say(true) starts a tone, window.say(false) ends it. */
const microphone = () => {
  if (!navigator.mediaDevices) return;
  navigator.mediaDevices.getUserMedia = async () => {
    const audio = new AudioContext();
    const to = audio.createMediaStreamDestination();
    const from = audio.createOscillator();
    const volume = audio.createGain();
    volume.gain.value = 0;
    from.connect(volume).connect(to);
    from.start();
    window.say = (on) => { volume.gain.value = on ? 0.8 : 0; };
    window.track = to.stream.getAudioTracks()[0];
    return to.stream;
  };
  // The voice of the browser, which would talk for some seconds.
  window.speechSynthesis.speak = () => {};
};
const speak = async (page, ms = 700) => {
  await page.evaluate(() => window.say(true));
  await page.waitForTimeout(ms);
  await page.evaluate(() => window.say(false));
};

test("command center: numbers, decisions, signals and the AI", async ({ open }) => {
  const page = await open("helm");
  await go(page, "/command-center");
  await expect(page.getByRole("heading", { level: 1, name: "Command Center" })).toBeVisible();
  await api(page, "POST", "/api/records/deals", { title: "Machines", value: 2000, stage: "qualified" });
  await api(page, "POST", "/api/records/tasks", { title: "Call the supplier", due_at: "2026-01-01T08:00:00Z" });
  await button(page, "Refresh").click();
  await expect(kpi(page, "Value of open deals")).toContainText("2,000");
  await expect(kpi(page, "Active deals")).toContainText("1");
  await expect(panel(page, "Needs attention")).toContainText("Late tasks");
  const waits = panel(page, "Waits for your decision");
  await expect(waits.locator("li")).toHaveCount(3);
  await button(waits, "Approve: Offer a discount").click();
  await toast(page, "Approved.");
  await expect(waits.locator("li")).toHaveCount(2);
  await button(waits, "Reject: Invoice #7 of Acme is 31 days late").click();
  await toast(page, "Rejected. Nothing was done.");
  await expect(waits.locator("li")).toHaveCount(1);
  await expect(panel(page, "What happened").locator("li").first()).toBeVisible();

  const signals = panel(page, "Signals");
  await signals.getByRole("button", { name: /^How it was counted/ }).first().click();
  await expect(signals).toContainText("nobody approved or rejected yet");
  const brief = panel(page, "Briefing of today");
  await expect(brief).toContainText("Counted from your workspace");
  await button(brief, "Let the AI write it").click();
  await expect(brief).toContainText("Open deals are worth 2000.");
  // A number that the AI made up is not shown.
  await expect(brief).not.toContainText("987654");
  await expect(brief).toContainText("Sentences left out");
  await page.screenshot({ path: "screens/center.png", fullPage: true });

  await button(page, "Ask the AI about the numbers").click();
  const box = dialog(page);
  await button(box, "Write it").click();
  await expect(box).toContainText("The deals are the main thing");
  await button(box, "Report").click();
  await button(box, "Write it").click();
  await expect(box).toContainText("One deal carries everything");
  await button(box, "Ask a question").click();
  await expect(button(box, "Ask")).toBeDisabled();
  await box.getByLabel("Your question").fill("What are the deals worth?");
  await button(box, "Ask").click();
  await expect(box).toContainText("The open deals are worth 2000.");
  await expect(box).toContainText("Sales");
  await page.screenshot({ path: "screens/center_console.png" });
  await box.getByLabel("Your question").fill("AI-BREAKS please");
  await button(box, "Ask").click();
  await expect(box.getByRole("alert")).toContainText("Here is what your numbers say.");
  await page.keyboard.press("Escape");

  // What is asked here is answered beside the page.
  await page.getByLabel("Ask the agent").fill("How many deals are there?");
  await button(page.locator("main"), "Send").click();
  await expect(page.getByRole("dialog", { name: "AI Agent" }).getByText("You have 1 deals.")).toBeVisible();

  const staff = await open("helm-staff");
  await go(staff, "/command-center");
  await expect(kpi(staff, "Active deals")).toBeVisible();
  await expect(staff.getByText("Revenue collected")).toHaveCount(0);
  await expect(staff.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
});

test("command center: a workspace where nothing happened, on a phone in Arabic", async ({ open }) => {
  const page = await open("blank", { ...PHONE, lang: "ar" });
  await go(page, "/command-center");
  await expect(page.getByText("لا يوجد ما ينتظر الموافقة.")).toBeVisible();
  await expect(page.getByText("لا يوجد ما يلفت النظر الآن.")).toBeVisible();
  await expect(page.getByText("يُسجَّل هنا العمل في أقسام النشاط.")).toBeVisible();
  const wide = await page.evaluate(() => [document.documentElement, document.querySelector("main")].map((e) => e.scrollWidth - e.clientWidth));
  expect(Math.max(...wide)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "screens/center_phone.png", fullPage: true });
  await page.getByRole("button", { name: "اسأل الذكاء الاصطناعي عن الأرقام" }).click();
  await expect(dialog(page)).toBeVisible();
  await page.screenshot({ path: "screens/center_phone_console.png" });
});

test("voice: speaks, listens, is interrupted, muted and typed to", async ({ open }) => {
  const page = await open("helm");
  await page.addInitScript(microphone);
  await go(page, "/command-center");
  await button(page, "Talk").click();
  const box = page.getByRole("dialog", { name: "Voice conversation" });
  await expect(box.getByRole("status")).toHaveText("Listening…");
  await speak(page);
  await expect(box.getByText(HEARD, { exact: true })).toBeVisible();
  await expect(box.getByText(`You said: ${HEARD}`)).toBeVisible();
  await expect(box.getByRole("status")).toHaveText("Speaking. Talk to interrupt.");
  await page.screenshot({ path: "screens/voice.png" });
  // Spoken over, it is quiet at once and listens to what is said now.
  const again = page.waitForResponse("**/api/agent/transcribe");
  await speak(page);
  await again;
  await expect(box.getByRole("status")).toHaveText("Speaking. Talk to interrupt.");
  await button(box, "Stop speaking").click();
  await expect(box.getByRole("status")).toHaveText("Listening…");

  await button(box, "Mute").click();
  await expect(box.getByRole("status")).toHaveText("The microphone is off.");
  expect(await page.evaluate(() => window.track.enabled)).toBe(false);
  await box.getByLabel("Or write it").fill("Add a lead named Voiced and remind me to call Voiced");
  await button(box, "Send").click();
  await expect(box.getByRole("heading", { name: "Plan in 2 steps" })).toBeVisible();
  await button(box, "Run the plan").click();
  await expect(box.getByRole("heading", { name: "Plan in 2 steps" })).toHaveCount(0);
  await expect(box.getByRole("status")).toHaveText("The microphone is off.", { timeout: 20_000 });
  await button(box, "Turn the microphone on").click();
  await expect(box.getByRole("status")).toHaveText("Listening…");

  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  expect(await page.evaluate(() => window.track.readyState)).toBe("ended");
  // It stays in the same conversation, beside the page: it was said twice, and both are there.
  await expect(page.getByRole("dialog", { name: "AI Agent" }).getByText(`You said: ${HEARD}`)).toHaveCount(2);
  await go(page, "/sales#leads");
  await expect(row(page, "Voiced").first()).toBeVisible();
});

test("voice: without a microphone everything can be written", async ({ open }) => {
  const page = await open("blank", { ...PHONE, lang: "ar" });
  await page.addInitScript(() => {
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("No", "NotAllowedError"); };
  });
  await go(page, "/ai-agent");
  await button(page, "محادثة صوتية").click();
  const box = page.getByRole("dialog", { name: "محادثة صوتية" });
  await expect(box.getByRole("alert")).toContainText("المتصفح لا يسمح باستخدام الميكروفون هنا.");
  await expect(button(box, "كتم الصوت")).toHaveCount(0);
  await box.getByLabel("أو اكتب رسالتك").fill("صباح الخير");
  await button(box, "إرسال").click();
  await expect(box.getByText("You said: صباح الخير")).toBeVisible();
  await page.screenshot({ path: "screens/voice_phone.png" });
  await button(box, "إنهاء المحادثة").click();
  await expect(box).toHaveCount(0);
});
