// Meetings of the operations hub: notes, plans, a real recording in the browser and a long file.
import { writeFileSync } from "node:fs";
import { api, button, dialog, expect, field, go, needs, panel, PHONE, remove, submit, test, toast } from "./kit.mjs";

const HEARD = "We agreed to deliver the order on Sunday.";
const said = (page) => panel(page, "What was said");
const tasks = async (page) => (await api(page, "GET", "/api/records/tasks?q=courier")).data;

/** A tone instead of a microphone and of the window of a meeting. The recorder is the real one. */
const sound = () => {
  // An empty page has none.
  if (!navigator.mediaDevices) return;
  const tone = () => {
    const audio = new AudioContext();
    const to = audio.createMediaStreamDestination();
    const from = audio.createOscillator();
    from.connect(to);
    from.start();
    return to.stream;
  };
  navigator.mediaDevices.getUserMedia = async () => tone();
  navigator.mediaDevices.getDisplayMedia = async () => new MediaStream([...tone().getTracks(), ...document.createElement("canvas").captureStream(1).getTracks()]);
};

/** Fifty-six minutes of quiet, larger than the AI takes at once. */
function longFile() {
  const data = 27 * 1024 * 1024;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data, 4);
  head.write("WAVEfmt ", 8);
  for (const [at, value, long] of [[16, 16, 1], [20, 1], [22, 1], [24, 8000, 1], [28, 8000, 1], [32, 1], [34, 8]]) head[long ? "writeUInt32LE" : "writeUInt16LE"](value, at);
  head.write("data", 36);
  head.writeUInt32LE(data, 40);
  return Buffer.concat([head, Buffer.alloc(data, 128)]);
}

test("notes become tasks once, and what the AI wrote is kept", async ({ open }) => {
  const page = await open("meet");
  await go(page, "/operations-hub#meetings");
  await expect(said(page)).toContainText("No meetings yet. Capture one above.");
  await page.getByRole("button", { name: /^Add notes/ }).click();
  await needs(page, "Name of the meeting");
  page.allowed.add(422);
  await submit(page, { "Name of the meeting": "Kickoff", "Notes or transcript": "too short" }, { error: "at least 12 characters" });
  await submit(page, { "Notes or transcript": "Sara will book the courier for the order." });
  await toast(page, "Saved.");
  await expect(said(page).getByRole("heading", { name: "Kickoff" })).toBeVisible();
  await expect(said(page)).toContainText("Sara will book the courier");

  await button(page, "Take out tasks and decisions").click();
  await toast(page, "Tasks added to the board: 1");
  await expect(said(page)).toContainText("Deliver on Sunday");
  await expect(button(page, "Take out tasks and decisions")).toBeHidden();
  expect(await tasks(page)).toHaveLength(1);

  await button(page, "Short summary").click();
  await expect(said(page)).toContainText("They deliver on Sunday.");
  await button(page, "Add tasks to the board").click();
  await expect(said(page)).toContainText("Book the courier (already on the board)");
  expect(await tasks(page)).toHaveLength(1);
  await page.reload();
  // Opened again from what was kept.
  let asked = 0;
  page.on("request", (r) => (asked += r.url().includes("/run") && r.postData()?.includes("meeting_action") ? 1 : 0));
  await page.getByRole("button", { name: /^Short summary/ }).click();
  await expect(said(page)).toContainText("They deliver on Sunday.");
  expect(asked).toBe(0);
});

test("plan a meeting, and delete it", async ({ open }) => {
  const page = await open("meet");
  await go(page, "/operations-hub#meetings");
  await page.getByRole("button", { name: /^Schedule a meeting/ }).click();
  page.allowed.add(422);
  await submit(page, { "Name of the meeting": "Demo", Host: "Sara", Day: "2027-07-10", "Starts at": "15:00", "Ends at": "14:00", "Time zone": "Asia/Dubai" }, { error: "The meeting must end after it starts." });
  await submit(page, { "Ends at": "15:45" });
  await toast(page, "Scheduled.");
  await expect(said(page)).toContainText("10 Jul 2027, 15:00 – 15:45");
  await expect(said(page)).toContainText("Asia/Dubai");
  await expect(said(page)).toContainText("45 min");
  await remove(page, "Delete Demo");
  await expect(panel(page, "Library")).not.toContainText("Demo");
});

test("record in the browser while working on another page", async ({ open }) => {
  const page = await open("meet");
  await page.addInitScript(sound);
  await go(page, "/operations-hub#meetings");
  await page.getByRole("button", { name: /^Voice note/ }).click();
  const bar = page.getByRole("region", { name: "Recording" });
  await expect(bar).toContainText("00:01");
  await bar.getByRole("button", { name: "Cancel the recording" }).click();
  await expect(bar).toBeHidden();

  await page.getByRole("button", { name: /^Record a meeting/ }).click();
  await field(bar, "Name of the recording").fill("Supplier call");
  await page.locator('a[href="/dashboard"]').first().click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(bar).toContainText("00:03");
  await button(bar, "Stop and save").click();
  await expect(bar).toContainText("Saved. The AI is reading it now.");
  await go(page, "/operations-hub#meetings");
  await panel(page, "Library").getByRole("button", { name: /^Supplier call/ }).click();
  await expect(said(page)).toContainText(HEARD, { timeout: 45_000 });
  await expect(said(page)).toContainText("Deliver on Sunday");
});

test("a long file is cut into parts", async ({ open }, info) => {
  const page = await open("meet");
  await go(page, "/operations-hub#meetings");
  await page.getByRole("button", { name: /^Upload a recording/ }).click();
  const input = dialog(page).getByLabel("File", { exact: true });
  page.allowed.add(422);
  await input.setInputFiles({ name: "notes.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not a recording") });
  await submit(page, {}, { error: "This is not a recording we can read" });
  // From the disk: twenty-seven megabytes sent through the test itself are too slow on a busy machine.
  const file = info.outputPath("board.wav");
  writeFileSync(file, longFile());
  await input.setInputFiles(file);
  await submit(page, { "Name of the meeting": "Board meeting" });
  await toast(page, "Uploaded. The AI is reading it now.");
  await expect.poll(async () => (await api(page, "GET", "/api/operations/meetings")).meetings.find((m) => m.title === "Board meeting").transcript?.split(HEARD).length, { timeout: 60_000 }).toBe(4);
  await expect(said(page)).toContainText("They agreed on a day.", { timeout: 20_000 });
});

test("a member reads, and Arabic fits a small phone", async ({ open }) => {
  const staff = await open("meet-staff");
  await go(staff, "/operations-hub#meetings");
  await expect(panel(staff, "Library")).toBeVisible();
  await expect(staff.getByRole("button", { name: /^Add notes/ })).toHaveCount(0);
  const page = await open("meet", { lang: "ar", ...PHONE });
  await go(page, "/operations-hub#meetings");
  await expect(page.getByRole("heading", { name: "ما قيل في الاجتماع", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
