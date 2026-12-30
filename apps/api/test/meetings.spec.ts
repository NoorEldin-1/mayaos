import { createHmac } from "crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { Prisma } from "@prisma/client";
import request from "supertest";
import { GoogleMeet } from "../src/business/meetings/google-meet.service";
import { titleKey } from "../src/business/meetings/meeting-tasks";
import { MeetingsService } from "../src/business/meetings/meetings.service";
import { momentIn } from "../src/business/support";
import { encryptString } from "../src/common/crypto";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { PublishQueue } from "../src/posts/publish.queue";
import type { Browser, Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(200, 7)]);
const OURS = ["UPLOADS_DIR", "FFMPEG_PATH", "ZOOM_WEBHOOK_SECRET", "AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"];

describe("meetings", () => {
  let h: Harness;
  let meetings: MeetingsService;
  let folder: string;
  const env = environment();
  const before = Object.fromEntries(OURS.map((k) => [k, process.env[k]]));
  const kit = books(() => h);
  const { act, done, refused } = kit.runner("operations-hub");
  let queued: string[];
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "meetings-"));
    process.env.UPLOADS_DIR = folder;
    h = await startApp();
    meetings = h.app.get(MeetingsService);
  });
  beforeEach(async () => {
    env.start();
    // A recording that failed is kept on purpose, so each test starts with an empty folder.
    rmSync(join(folder, "meetings"), { recursive: true, force: true });
    Object.assign(process.env, { UPLOADS_DIR: folder, AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
    delete process.env.FFMPEG_PATH;
    delete process.env.ZOOM_WEBHOOK_SECRET;
    await h.reset();
    queued = [];
    jest.spyOn(h.app.get(PublishQueue).slow, "add").mockImplementation(async (name, data) => { queued.push(`${name}:${data.id}`); return undefined as never; });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    for (const key of OURS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    rmSync(folder, { recursive: true, force: true });
    await h.app.close();
  });

  const FOUND = { summary: "Ship on Friday", tasks: [{ title: "Call the client", priority: "high" }, { title: "Send the offer", priority: "medium" }], decisions: ["Launch in March", { text: "Hire a designer" }, " "] };
  /** What is heard, and what the AI makes of it. `files` are addresses that hold a recording. */
  function world({ hears = "Ali will call the client." as string | null, thinks = FOUND as unknown, files = {} as Record<string, Buffer | { to: string }>, more = (() => undefined) as (path: string) => object | undefined } = {}) {
    const calls = fake(({ path }) => {
      const other = more(path);
      if (other) return other;
      if (path.endsWith("/audio/transcriptions")) return hears === null ? { status: 500, error: { message: "down" } } : { text: hears };
      if (thinks === null) return { status: 500, error: { message: "down" } };
      return { model: "gpt-4o-mini", choices: [{ message: { content: typeof thinks === "string" ? thinks : JSON.stringify(thinks) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } };
    });
    const spy = jest.mocked(global.fetch);
    const inner = spy.getMockImplementation()!;
    const fetched: { url: string; auth: string | null }[] = [];
    spy.mockImplementation(async (input, init) => {
      const file = files[String(input)];
      if (!file) return inner(input, init);
      fetched.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      return Buffer.isBuffer(file) ? new Response(new Uint8Array(file)) : new Response(null, { status: 302, headers: { Location: file.to } });
    });
    const prompts = () => calls.filter((c) => c.path.includes("chat/completions")).map((c) => JSON.stringify(c.body.messages));
    const heard = () => calls.filter((c) => c.path.endsWith("/audio/transcriptions")).length;
    return { calls, fetched, prompts, heard };
  }
  const add = (organization_id: string, data: Partial<Prisma.meetingsUncheckedCreateInput> = {}) => h.db.meetings.create({ data: { organization_id, external_id: `notes-${Math.random()}`, title: "Weekly", status: "analyzed", transcript: "Ali will call the client.", ...data } });
  const fresh = (id: string) => h.db.meetings.findUniqueOrThrow({ where: { id } });
  const board = (where: Prisma.work_tasksWhereInput = {}) => h.db.work_tasks.findMany({ where, orderBy: { created_at: "asc" } });
  const upload = (b: Browser, fields: Record<string, string> = {}, bytes = WEBM, name = "rec.webm") => {
    let req = b.agent.post("/api/operations/meetings/record").set("X-XSRF-TOKEN", b.token);
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach("audio", bytes, name);
  };
  const files = () => (existsSync(join(folder, "meetings")) ? readdirSync(join(folder, "meetings")) : []);

  describe("taking out tasks and decisions", () => {
    it("adds each task once, and puts tasks and decisions on record", async () => {
      const { b, org, user } = await h.signedIn();
      const lead = await h.account("lead@example.com", "MANAGER", org.id);
      const m = await add(org.id);
      const { prompts } = world();
      const first = await done(b, "intake_meeting", { meeting_id: m.id });
      expect(first).toMatchObject({ status: "completed", summary: "Ship on Friday", transcript: "Ali will call the client.", decisions: ["Launch in March", "Hire a designer"], tasks_skipped: [], assignee_id: lead.user.id, capture_mode: "transcript" });
      expect(first.tasks_created).toHaveLength(2);
      expect(await board()).toMatchObject([
        { title: "Call the client", priority: "high", source: "intake_meeting", status: "todo", meeting_id: m.id, assignee_id: lead.user.id, intake_id: expect.any(String) },
        { title: "Send the offer", priority: "normal" },
      ]);
      const records = await h.db.operations_intake.findMany();
      expect(records).toHaveLength(4);
      expect(records.every((r) => r.intake_status === "auto_executed" && r.source_type === "meeting" && r.channel === "meeting" && r.chunk_key!.startsWith(`meeting:${m.external_id}:`))).toBe(true);
      expect(await h.db.notifications.count({ where: { user_id: lead.user.id, type: "task_assigned" } })).toBe(2);
      expect(await fresh(m.id)).toMatchObject({ status: "analyzed", summary: "Ship on Friday", intake_result: { tasks_created: first.tasks_created, decisions: ["Launch in March", "Hire a designer"] } });
      expect(prompts()[0]).not.toContain("ALREADY");

      const second = await done(b, "intake_meeting", { meeting_id: m.id, assignee_id: user.id });
      expect(second).toMatchObject({ tasks_created: [], tasks_skipped: ["Call the client", "Send the offer"], assignee_id: user.id });
      expect(prompts()[1]).toContain("ALREADY extracted");
      expect(await board()).toHaveLength(2);
      expect(await h.db.operations_intake.count()).toBe(4);
      expect(((await fresh(m.id)).intake_result as Row).tasks_created).toHaveLength(2);
    });

    it("reads pasted notes that belong to no meeting", async () => {
      const { b, user } = await h.signedIn();
      world();
      expect(await done(b, "intake_meeting", { transcript: "We talked." })).toMatchObject({ status: "completed", assignee_id: user.id });
      expect(await board({ meeting_id: null })).toHaveLength(2);
      // Nobody is told about what they did themselves.
      expect(await kit.told("task_assigned")).toBe(0);
    });

    it("says why it could not", async () => {
      const { b, org } = await h.signedIn();
      world({ thinks: null });
      await refused(b, "intake_meeting", {}, "no_transcript");
      expect(await done(b, "intake_meeting", { transcript: "We talked." })).toMatchObject({ status: "ai_failure", ai_error: expect.any(String) });
      expect(await board()).toHaveLength(0);
      const stranger = await h.signedIn("other@example.com");
      await act(stranger.b, "intake_meeting", { meeting_id: (await add(org.id)).id }).expect(404);
      const agent = await h.signedIn("agent@example.com", "USER", org.id);
      await act(agent.b, "intake_meeting", { transcript: "We talked." }).expect(403);
    });

    it("hears a recording at a public address, and never opens one of our own network", async () => {
      const { b } = await h.signedIn();
      const { heard, fetched } = world({ files: { "https://1.1.1.1/call.webm": WEBM, "http://127.0.0.1/secret": WEBM, "http://169.254.169.254/latest": WEBM } });
      expect(await done(b, "intake_meeting", { audio_url: "https://1.1.1.1/call.webm" })).toMatchObject({ status: "completed", transcript: "Ali will call the client." });
      for (const audio_url of ["http://127.0.0.1/secret", "http://169.254.169.254/latest"]) await act(b, "intake_meeting", { audio_url }).expect(422);
      expect(fetched).toHaveLength(1);
      expect(heard()).toBe(1);
      expect(files()).toEqual([]);
      jest.mocked(global.fetch).mockRestore();
      world({ hears: null, files: { "https://1.1.1.1/call.webm": WEBM } });
      await refused(b, "intake_meeting", { audio_url: "https://1.1.1.1/call.webm" }, "transcription_failed");
    });

    it("tells titles apart that differ, and not those only written differently", () => {
      expect(titleKey("متابعة العميل")).toBe(titleKey("متابعه العميل"));
      expect(titleKey("إرسال العرض")).toBe(titleKey("ارسال العرض"));
      expect(titleKey("  CALL — the client. ")).toBe(titleKey("Call the client"));
      expect(titleKey("Review Q3 budget")).not.toBe(titleKey("Review Q4 budget"));
      expect(titleKey("Call Ahmed")).not.toBe(titleKey("Call Sara"));
    });
  });

  describe("asking the AI about a meeting", () => {
    it.each(["short_summary", "detailed_summary", "detailed_summary_citation", "summary_action_items", "smart_advice", "prepare_slides"])("writes %s and keeps it", async (action_type) => {
      const { b, org } = await h.signedIn();
      const m = await add(org.id, { outputs: { other: { text: "kept" } } });
      const { prompts } = world({ thinks: "A crisp answer." });
      expect(await done(b, "meeting_action", { meeting_id: m.id, action_type })).toMatchObject({ status: "ok", action_type, output: { text: "A crisp answer." } });
      expect((await fresh(m.id)).outputs).toEqual({ other: { text: "kept" }, [action_type]: { text: "A crisp answer." } });
      expect(prompts()[0]).toContain("transcript's language");
    });

    it("adds only new tasks, however often it is asked", async () => {
      const { b, org } = await h.signedIn();
      const m = await add(org.id);
      const again = () => done(b, "meeting_action", { meeting_id: m.id, action_type: "generate_tasks" });
      const says = (...titles: string[]) => { jest.restoreAllMocks(); return world({ thinks: { tasks: titles.map((title) => ({ title })) } }); };
      says("Call the client", "Call the client");
      expect((await again()).output).toEqual({ text: "- Call the client\n- Call the client (already on the board)", created: 1, skipped: 1 });
      await h.db.work_tasks.updateMany({ data: { status: "done" } });
      const { prompts } = says("  CALL THE CLIENT.  ");
      expect((await again()).output).toMatchObject({ created: 0, skipped: 1, text: expect.stringContaining("already on the board") });
      expect(prompts()[0]).toContain("ALREADY extracted");
      says();
      expect((await again()).output).toEqual({ text: "No new tasks found.", created: 0, skipped: 0 });
      expect(await board({ meeting_id: m.id })).toHaveLength(1);
      // The same work in another meeting is work of its own.
      const other = await add(org.id);
      says("Call the client");
      await done(b, "meeting_action", { meeting_id: other.id, action_type: "generate_tasks" });
      expect(await board({ meeting_id: other.id })).toHaveLength(1);
    });

    it("refuses what it cannot do, and keeps nothing of a failure", async () => {
      const { b, org } = await h.signedIn();
      const m = await add(org.id);
      world({ thinks: null });
      await refused(b, "meeting_action", { meeting_id: m.id, action_type: "nope" }, "unknown_action_type");
      await refused(b, "meeting_action", { meeting_id: m.id, action_type: "constructor" }, "unknown_action_type");
      await refused(b, "meeting_action", { meeting_id: (await add(org.id, { transcript: null })).id, action_type: "short_summary" }, "no_transcript");
      for (const action_type of ["short_summary", "generate_tasks"]) expect(await done(b, "meeting_action", { meeting_id: m.id, action_type })).toMatchObject({ status: "ai_failure" });
      expect((await fresh(m.id)).outputs).toEqual({});
      const agent = await h.signedIn("agent@example.com", "USER", org.id);
      await act(agent.b, "meeting_action", { meeting_id: m.id, action_type: "short_summary" }).expect(403);
    });
  });

  describe("the library", () => {
    it("takes a recording, reads it once, and lets the sound go", async () => {
      const { b, org } = await h.signedIn();
      const { heard } = world();
      const { body } = await upload(b, { source: "mic", title: "Standup" }).expect(201);
      expect(body).toMatchObject({ status: "ok", kind: "voice_note" });
      expect(queued).toEqual([`meeting-read:${body.meeting}`]);
      expect(await fresh(body.meeting)).toMatchObject({ provider: "manual", title: "Standup", status: "pending", external_id: expect.stringMatching(/^mic-/), recording_url: null });
      expect(files()).toHaveLength(1);
      await b.get(`/api/operations/meetings/${body.meeting}/recording`).expect(200).expect("Content-Type", /audio\/webm/);
      await Promise.all([meetings.read(body.meeting), meetings.read(body.meeting)]);
      await meetings.read(body.meeting);
      expect(heard()).toBe(1);
      expect(await fresh(body.meeting)).toMatchObject({ status: "analyzed", transcript: "Ali will call the client.", summary: "Ship on Friday", audio_path: null });
      expect(await board({ organization_id: org.id })).toHaveLength(2);
      expect(files()).toEqual([]);
      const { body: page } = await b.get("/api/operations/meetings").expect(200);
      expect(page).toMatchObject({ connected: [], meetings: [{ id: body.meeting, source: "mic", status: "analyzed", tasks: 2, decisions: ["Launch in March", "Hire a designer"], extracted: true, recording: false }] });
      await b.get(`/api/operations/meetings/${body.meeting}/recording`).expect(404);
    });

    it("names what has no name, and takes only recordings", async () => {
      const { b, org } = await h.signedIn();
      world();
      const { body } = await upload(b).expect(201);
      expect(body.kind).toBe("recording");
      expect(await fresh(body.meeting)).toMatchObject({ title: "Screen recording", external_id: expect.stringMatching(/^recorded-/) });
      await upload(b, {}, Buffer.from("just text, not sound"), "rec.webm").expect(422);
      await upload(b, { title: "x".repeat(161) }).expect(422);
      await upload(b, { source: "elsewhere" }).expect(422);
      await b.post("/api/operations/meetings/record").expect(422);
      expect(files()).toHaveLength(1);
      const agent = await h.signedIn("agent@example.com", "USER", org.id);
      await upload(agent.b).expect(403);
      expect(files()).toHaveLength(1);
      await b.del(`/api/operations/meetings/${body.meeting}`).expect(200);
      expect(files()).toEqual([]);
    });

    it("cuts a long recording into parts, and pays for its length", async () => {
      const { b } = await h.signedIn();
      const { calls, heard } = world();
      const cutter = join(folder, "cut.sh");
      // Stands in for ffmpeg: its last word is where the parts go.
      writeFileSync(cutter, '#!/bin/sh\nfor last; do :; done\nd=$(dirname "$last")\nhead -c 4800000 /dev/zero > "$d/000.mp3"\nhead -c 1000 /dev/zero > "$d/001.mp3"\n');
      chmodSync(cutter, 0o755);
      process.env.FFMPEG_PATH = cutter;
      const { body } = await upload(b, { source: "upload" }, Buffer.concat([WEBM, Buffer.alloc(6 * 1024 * 1024)])).expect(201);
      await meetings.read(body.meeting);
      expect(heard()).toBe(2);
      expect((calls[0].body.file as File).name).toBe("000.mp3");
      expect(await fresh(body.meeting)).toMatchObject({ status: "analyzed", transcript: "Ali will call the client.\n\nAli will call the client." });
      const costs = (await h.db.ai_usage.findMany({ where: { model: "whisper-1" } })).map((u) => Number(u.cost)).sort((x, y) => y - x);
      expect(costs).toEqual([0.12, 0.05]);
    });

    it("keeps a recording that could not be read, and tries again without paying twice", async () => {
      const { b } = await h.signedIn();
      world({ hears: null });
      const { body: { meeting: id } } = await upload(b).expect(201);
      await meetings.read(id);
      expect(await fresh(id)).toMatchObject({ status: "failed", last_error: "transcription_failed" });
      expect(files()).toHaveLength(1);
      expect((await b.get("/api/operations/meetings")).body.meetings[0]).toMatchObject({ retryable: true, recording: true, error: "transcription_failed" });
      jest.mocked(global.fetch).mockRestore();
      world({ thinks: null });
      await b.post(`/api/operations/meetings/${id}/retry`).expect(200);
      expect(queued).toHaveLength(2);
      await meetings.read(id);
      expect(await fresh(id)).toMatchObject({ status: "failed", last_error: "intake_failed", transcript: "Ali will call the client." });
      jest.mocked(global.fetch).mockRestore();
      const { heard } = world();
      await b.post(`/api/operations/meetings/${id}/retry`).expect(200);
      await meetings.read(id);
      expect(heard()).toBe(0);
      expect((await fresh(id)).status).toBe("analyzed");
      expect(files()).toEqual([]);
      expect((await b.post(`/api/operations/meetings/${id}/retry`)).body.reason_code).toBe("not_retryable");
    });

    it("waits when the money is used up, and says when nobody spoke or the file is gone", async () => {
      const { b, org } = await h.signedIn();
      world();
      const { body: { meeting: id } } = await upload(b).expect(201);
      process.env.AI_ENABLED = "false";
      await meetings.read(id);
      delete process.env.AI_ENABLED;
      expect(await fresh(id)).toMatchObject({ status: "pending", last_error: "deferred_quota" });
      expect(files()).toHaveLength(1);
      await meetings.read(id);
      expect(await fresh(id)).toMatchObject({ status: "analyzed", last_error: null });

      const gone = await add(org.id, { transcript: null, status: "pending", audio_path: "nothing.webm" });
      await meetings.read(gone.id);
      expect(await fresh(gone.id)).toMatchObject({ status: "failed", last_error: "audio_unavailable" });
      jest.mocked(global.fetch).mockRestore();
      world({ hears: "" });
      const { body: silent } = await upload(b).expect(201);
      await meetings.read(silent.meeting);
      expect(await fresh(silent.meeting)).toMatchObject({ status: "failed", last_error: "no_transcript" });
      await meetings.read("nobody");
    });

    it("keeps notes, plans meetings at the clock of their place, and deletes", async () => {
      const { b, org } = await h.signedIn();
      const { body: { meeting } } = await b.post("/api/operations/meetings/notes", { title: "Kickoff", notes: "Ali will call the client." }).expect(201);
      expect(await fresh(meeting)).toMatchObject({ status: "analyzed", transcript: "Ali will call the client.", intake_result: null });
      await b.post("/api/operations/meetings/notes", { title: "Kickoff", notes: "too short" }).expect(422);

      const plan = { title: "Demo", host: "Sara", date: "2027-07-10", start_time: "15:00", end_time: "15:45", timezone: "Africa/Cairo" };
      const { body } = await b.post("/api/operations/meetings/schedule", plan).expect(201);
      expect(await fresh(body.meeting)).toMatchObject({ status: "scheduled", host: "Sara", timezone: "Africa/Cairo", started_at: new Date("2027-07-10T12:00:00Z"), ended_at: new Date("2027-07-10T12:45:00Z") });
      for (const end_time of ["15:00", "14:00"]) expect((await b.post("/api/operations/meetings/schedule", { ...plan, end_time }).expect(422)).body.reason_code).toBe("end_before_start");
      for (const wrong of [{ timezone: "Mars/One" }, { date: "2027-02-30" }, { start_time: "25:00" }, { title: "" }]) await b.post("/api/operations/meetings/schedule", { ...plan, ...wrong }).expect(422);

      const agent = await h.signedIn("agent@example.com", "USER", org.id);
      await agent.b.get("/api/operations/meetings").expect(200);
      await agent.b.post("/api/operations/meetings/schedule", plan).expect(403);
      await agent.b.del(`/api/operations/meetings/${meeting}`).expect(403);
      await agent.b.get(`/api/operations/meetings/${meeting}/recording`).expect(403);
      const stranger = await h.signedIn("other@example.com");
      await stranger.b.del(`/api/operations/meetings/${meeting}`).expect(404);

      await h.db.work_tasks.create({ data: { organization_id: org.id, title: "Stays", meeting_id: meeting } });
      await b.del(`/api/operations/meetings/${meeting}`).expect(200);
      expect(await board()).toMatchObject([{ title: "Stays", meeting_id: null }]);
      await kit.off(org.id, "operations-hub");
      expect((await b.get("/api/operations/meetings").expect(403)).body.reason_code).toBe("module_disabled");
    });

    it("knows the hour where the clocks change", () => {
      expect(momentIn("2026-01-10", "12:00", "America/New_York").toISOString()).toBe("2026-01-10T17:00:00.000Z");
      expect(momentIn("2026-07-10", "12:00", "America/New_York").toISOString()).toBe("2026-07-10T16:00:00.000Z");
      expect(momentIn("2026-03-08", "08:00", "America/New_York").toISOString()).toBe("2026-03-08T12:00:00.000Z");
    });
  });

  describe("recordings of Zoom", () => {
    const SECRET = "zoom-secret";
    const send = (payload: object, { secret = SECRET, at = "1700000000" } = {}) => {
      const text = JSON.stringify(payload);
      return request(h.app.getHttpServer()).post("/webhooks/meetings/zoom").set("Content-Type", "application/json").set("x-zm-request-timestamp", at).set("x-zm-signature", `v0=${createHmac("sha256", secret).update(`v0:${at}:${text}`).digest("hex")}`).send(text);
    };
    const finished = (more: object = {}) => ({ event: "recording.completed", payload: { object: { account_id: "acc-1", uuid: "zm-1", topic: "Sales call", host_email: "sara@acme.io", start_time: "2026-12-01T10:00:00Z", recording_files: [{ file_type: "M4A", download_url: "https://zoom.us/rec/a" }, { file_type: "MP4", download_url: "https://zoom.us/rec/v" }], ...more } } });
    const connect = (org: string, identifier: "zoom" | "google" = "zoom") => h.app.get(IntegrationsService).create(org, identifier, { name: identifier, provider_identifier: "acc-1", access_token: "secret-token" } as never);

    it("proves that the address is ours, and signs nothing else", async () => {
      process.env.ZOOM_WEBHOOK_SECRET = SECRET;
      const ask = (plainToken: string) => send({ event: "endpoint.url_validation", payload: { plainToken } }, { secret: "none" });
      expect((await ask("abc123").expect(200)).body).toEqual({ plainToken: "abc123", encryptedToken: createHmac("sha256", SECRET).update("abc123").digest("hex") });
      await ask("v0:1700000000:{}").expect(400);
    });

    it("answers only what Zoom signed, and only for a workspace that is connected", async () => {
      await send(finished()).expect(401);
      process.env.ZOOM_WEBHOOK_SECRET = SECRET;
      await send(finished(), { secret: "wrong" }).expect(401);
      const { org } = await h.signedIn();
      await connect(org.id);
      expect((await send({ event: "meeting.started", payload: { object: { uuid: "x" } } }).expect(200)).body).toEqual({ status: "ignored" });
      for (const account_id of ["", "acc-2"]) expect((await send(finished({ account_id })).expect(200)).body).toEqual({ status: "no_connection" });
      expect(await h.db.meetings.count()).toBe(0);
    });

    it("brings the recording once, with the token only for Zoom", async () => {
      process.env.ZOOM_WEBHOOK_SECRET = SECRET;
      const { org } = await h.signedIn();
      await connect(org.id);
      const { fetched } = world({ files: { "https://zoom.us/rec/v": { to: "https://1.1.1.1/signed" }, "https://1.1.1.1/signed": WEBM } });
      await send(finished()).expect(200);
      await send(finished()).expect(200);
      const m = await h.db.meetings.findFirstOrThrow();
      expect(queued).toEqual([`meeting-read:${m.id}`]);
      expect(m).toMatchObject({ provider: "zoom", external_id: "zm-1", title: "Sales call", host: "sara@acme.io", status: "pending", started_at: new Date("2026-12-01T10:00:00Z") });
      expect(m.recording_url).not.toContain("zoom.us");
      await meetings.read(m.id);
      expect(fetched).toEqual([{ url: "https://zoom.us/rec/v", auth: "Bearer secret-token" }, { url: "https://1.1.1.1/signed", auth: null }]);
      expect(await fresh(m.id)).toMatchObject({ status: "analyzed", transcript: "Ali will call the client.", summary: "Ship on Friday" });
      expect(files()).toEqual([]);
      await send(finished()).expect(200);
      expect(queued).toHaveLength(1);
      // Only one that failed is brought again.
      await h.db.meetings.update({ where: { id: m.id }, data: { status: "failed" } });
      await send(finished()).expect(200);
      expect(queued).toHaveLength(2);
    });

    it.each([
      ["a stranger", "https://evil.example/rec", {}],
      ["a name that only looks like Zoom", "https://notzoom.us/rec", {}],
      ["an address without a lock", "http://zoom.us/rec", {}],
      ["a way into our own network", "https://zoom.us/rec", { "https://zoom.us/rec": { to: "https://127.0.0.1/admin" } }],
      ["a way back without a lock", "https://zoom.us/rec", { "https://zoom.us/rec": { to: "http://1.1.1.1/x" } }],
      ["a circle", "https://zoom.us/rec", { "https://zoom.us/rec": { to: "https://1.1.1.1/a" }, "https://1.1.1.1/a": { to: "https://1.1.1.1/a" } }],
      ["something that is no recording", "https://zoom.us/rec", { "https://zoom.us/rec": Buffer.from("<html>sign in</html>") }],
    ])("does not follow %s", async (_name, address, there) => {
      const { org } = await h.signedIn();
      await connect(org.id);
      const { fetched, heard } = world({ files: { "https://evil.example/rec": WEBM, "https://notzoom.us/rec": WEBM, "http://zoom.us/rec": WEBM, "https://127.0.0.1/admin": WEBM, "http://1.1.1.1/x": WEBM, ...there } as Record<string, Buffer | { to: string }> });
      const m = await add(org.id, { provider: "zoom", external_id: "z", status: "pending", transcript: null, recording_url: encryptString(address) });
      await meetings.read(m.id);
      expect(await fresh(m.id)).toMatchObject({ status: "failed", last_error: "recording_unavailable" });
      expect(heard()).toBe(0);
      expect(fetched.filter((f) => f.auth && !f.url.startsWith("https://zoom.us/"))).toEqual([]);
      expect(fetched.length).toBeLessThanOrEqual(6);
    });

    it("says so when the download breaks, or nobody is connected", async () => {
      const { org } = await h.signedIn();
      world();
      const m = await add(org.id, { provider: "zoom", external_id: "z", status: "pending", transcript: null, recording_url: encryptString("https://zoom.us/rec") });
      await meetings.read(m.id);
      expect((await fresh(m.id)).last_error).toBe("recording_unavailable");
      await connect(org.id);
      jest.mocked(global.fetch).mockRejectedValue(new Error("socket hang up"));
      await meetings.read(m.id);
      expect(await fresh(m.id)).toMatchObject({ status: "failed", last_error: "recording_fetch_failed" });
    });

    it("brings the calendar of Google, and the recordings that Meet leaves in Drive", async () => {
      const { org } = await h.signedIn();
      await connect(org.id, "google");
      const old = await add(org.id, { provider: "google", external_id: "ev-old", status: "analyzed", title: "Old name" });
      const items = [
        { id: "ev-1", summary: "Weekly sync", organizer: { email: "sara@acme.io" }, start: { dateTime: ago(3 * 60 * MINUTE).toISOString() }, end: { dateTime: ago(2 * 60 * MINUTE).toISOString() } },
        { id: "ev-2", summary: "Weekly sync", start: { dateTime: ago(-60 * MINUTE).toISOString() } },
        { id: "ev-3", start: { dateTime: ago(3 * 60 * MINUTE).toISOString() } }, { id: "ev-old", summary: "New name" }, { summary: "No id" },
      ];
      const drive = [{ id: "new", name: "Weekly Sync (2026) - Recording", createdTime: ago(60 * MINUTE).toISOString() }, { id: "last-week", name: "Weekly sync - Recording", createdTime: ago(7 * 24 * 60 * MINUTE).toISOString() }];
      const { calls } = world({ more: (path) => (path.includes("/calendar/v3/") ? { items } : path.endsWith("/drive/v3/files") ? { files: drive } : undefined) });
      const google = h.app.get(GoogleMeet);
      await google.sync();
      const all = Object.fromEntries((await h.db.meetings.findMany()).map((m) => [m.external_id, m]));
      expect(Object.keys(all).sort()).toEqual(["ev-1", "ev-2", "ev-3", "ev-old"]);
      expect(all["ev-old"]).toMatchObject({ id: old.id, title: "Old name", status: "analyzed" });
      // It takes the recording made after it, and one that has not happened takes none.
      expect(all["ev-1"]).toMatchObject({ status: "pending", host: "sara@acme.io", recording_url: expect.any(String) });
      expect([all["ev-2"], all["ev-3"]]).toMatchObject([{ status: "scheduled", recording_url: null }, { status: "scheduled", recording_url: null }]);
      expect(queued).toEqual([`meeting-read:${all["ev-1"].id}`]);
      expect(calls[0].query.get("singleEvents")).toBe("true");
      await google.sync(org.id);
      expect(queued).toHaveLength(1);
      expect(await h.db.meetings.count()).toBe(4);
      await kit.off(org.id, "operations-hub");
      calls.length = 0;
      await google.sync();
      expect(calls).toHaveLength(0);
    });
  });

  describe("every few minutes", () => {
    const older = (id: string, ms: number) => h.db.$executeRaw`UPDATE meetings SET updated_at = ${ago(ms)} WHERE id = ${id}`;
    const hub = (organization_id: string) => h.db.operations_hub_settings.create({ data: { organization_id, is_enabled: true } });

    it("reads what has words and was never read, once, and only where the hub is on", async () => {
      const { org } = await h.signedIn();
      const m = await add(org.id, { summary: "Written by hand" });
      await add(org.id, { transcript: "" });
      await add(org.id, { transcript: "Being read", status: "analyzing" });
      const { prompts } = world();
      await meetings.sweep();
      expect(prompts()).toHaveLength(0);
      await hub(org.id);
      await meetings.sweep();
      await meetings.sweep();
      expect(prompts()).toHaveLength(1);
      expect(await fresh(m.id)).toMatchObject({ summary: "Written by hand", status: "analyzed", intake_result: { decisions: ["Launch in March", "Hire a designer"] } });
      expect(await board()).toHaveLength(2);
    });

    it("does not come back to a meeting that has nothing to do, and waits after a failure", async () => {
      const { org } = await h.signedIn();
      await hub(org.id);
      const m = await add(org.id);
      const down = world({ thinks: null });
      await meetings.sweep();
      const asked = down.prompts().length;
      await meetings.sweep();
      expect(down.prompts()).toHaveLength(asked);
      expect((await fresh(m.id)).intake_result).toBeNull();
      await older(m.id, 61 * MINUTE);
      jest.mocked(global.fetch).mockRestore();
      const { prompts } = world({ thinks: { summary: "", tasks: [], decisions: [] } });
      await meetings.sweep();
      await meetings.sweep();
      expect(prompts()).toHaveLength(1);
      expect((await fresh(m.id)).intake_result).toEqual({ tasks_created: [], decisions: [] });
    });

    it("frees what a stopped worker held, once, and starts again what had to wait", async () => {
      const { org } = await h.signedIn();
      const url = encryptString("https://zoom.us/rec");
      const stuck = await add(org.id, { status: "fetching", transcript: null, recording_url: url });
      const twice = await add(org.id, { status: "fetching", transcript: null, recording_url: url, last_error: "stale_claim" });
      const now = await add(org.id, { status: "analyzing", transcript: null, recording_url: url });
      const waits = await add(org.id, { status: "pending", transcript: null, recording_url: url, last_error: "deferred_quota" });
      for (const { id } of [stuck, twice]) await older(id, 31 * MINUTE);
      await older(waits.id, 61 * MINUTE);
      await meetings.sweep();
      expect(queued.sort()).toEqual([`meeting-read:${stuck.id}`, `meeting-read:${waits.id}`].sort());
      expect(await fresh(stuck.id)).toMatchObject({ status: "failed", last_error: "stale_claim" });
      expect((await fresh(twice.id)).status).toBe("failed");
      expect((await fresh(now.id)).status).toBe("analyzing");
    });
  });
});
