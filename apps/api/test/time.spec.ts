import type { calendar_connections, Prisma } from "@prisma/client";
import { addDays, DAY, isoDay, momentIn } from "../src/business/support";
import { bodyFor, fromGoogle, fromOutlook } from "../src/business/time/calendars";
import { CalendarEvents } from "../src/business/time/events.service";
import { TimePlanner } from "../src/business/time/planner.service";
import { endBefore, expand, rest, toOutlook } from "../src/business/time/recurrence";
import { CalendarReminders } from "../src/business/time/reminders.service";
import { CalendarReview } from "../src/business/time/review.service";
import { mondayOf } from "../src/business/time/rules";
import { TimeSettingsStore } from "../src/business/time/settings.service";
import { CalendarSync } from "../src/business/time/sync.service";
import { encryptString } from "../src/common/crypto";
import type { Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const HOUR = 3_600_000;
const MONDAY = new Date("2026-06-01T00:00:00Z");
const OURS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "TIME_GOOGLE_CLIENT_ID", "TIME_GOOGLE_CLIENT_SECRET", "OUTLOOK_CLIENT_ID", "OUTLOOK_CLIENT_SECRET", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "TIME_RETRY_MS", "AI_RETRY_SLEEP_MS", "AI_TEXT_FALLBACKS"];
const clock = (dates: Date[]) => dates.map((d) => d.toISOString().slice(0, 16));

describe("rules of events that repeat", () => {
  const series = { rule: "RRULE:FREQ=DAILY", start: new Date("2026-03-27T08:00:00Z"), timezone: "Europe/Berlin" };
  test("nine o'clock stays nine o'clock when the clocks change", () => {
    // Berlin goes to summer time on 29 March 2026 and back on 25 October.
    expect(clock(expand(series, new Date("2026-03-28T00:00:00Z"), new Date("2026-03-31T00:00:00Z")))).toEqual(["2026-03-28T08:00", "2026-03-29T07:00", "2026-03-30T07:00"]);
    expect(clock(expand(series, new Date("2026-10-24T00:00:00Z"), new Date("2026-10-26T00:00:00Z")))).toEqual(["2026-10-24T07:00", "2026-10-25T08:00"]);
    // Cairo has summer time from the last Friday of April.
    expect(clock(expand({ rule: "FREQ=WEEKLY;BYDAY=TH,SA", start: new Date("2026-04-16T07:00:00Z"), timezone: "Africa/Cairo" }, new Date("2026-04-22T00:00:00Z"), new Date("2026-04-27T00:00:00Z")))).toEqual(["2026-04-23T07:00", "2026-04-25T06:00"]);
  });
  test("days, weeks, months and years", () => {
    const all = (rule: string, start: string, to: string) => clock(expand({ rule, start: new Date(start), timezone: "UTC" }, new Date(start), new Date(to)));
    expect(all("FREQ=DAILY;INTERVAL=2;COUNT=3", "2026-01-01T09:00Z", "2027-01-01")).toEqual(["2026-01-01T09:00", "2026-01-03T09:00", "2026-01-05T09:00"]);
    expect(all("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20260121T235959Z", "2026-01-05T09:00Z", "2027-01-01")).toEqual(["2026-01-05T09:00", "2026-01-07T09:00", "2026-01-19T09:00", "2026-01-21T09:00"]);
    // A month without a 31st has no turn.
    expect(all("FREQ=MONTHLY", "2026-01-31T09:00Z", "2026-06-01")).toEqual(["2026-01-31T09:00", "2026-03-31T09:00", "2026-05-31T09:00"]);
    expect(all("FREQ=MONTHLY;BYDAY=2TU,-1FR", "2026-01-01T09:00Z", "2026-02-28")).toEqual(["2026-01-13T09:00", "2026-01-30T09:00", "2026-02-10T09:00", "2026-02-27T09:00"]);
    expect(all("FREQ=YEARLY", "2024-02-29T09:00Z", "2029-01-01")).toEqual(["2024-02-29T09:00", "2028-02-29T09:00"]);
    expect(all("RRULE:FREQ=DAILY;COUNT=3\nEXDATE:20260102T090000Z", "2026-01-01T09:00Z", "2027-01-01")).toEqual(["2026-01-01T09:00", "2026-01-03T09:00"]);
    // The turns before the window count too.
    expect(clock(expand({ rule: "FREQ=DAILY;COUNT=5", start: new Date("2026-01-01T09:00Z"), timezone: "UTC" }, new Date("2026-01-04"), new Date("2026-02-01")))).toEqual(["2026-01-04T09:00", "2026-01-05T09:00"]);
  });
  test("a series is cut in two, and Microsoft hears the same rule", () => {
    const cut = { rule: "FREQ=DAILY;COUNT=5", start: new Date("2026-01-01T09:00Z"), timezone: "UTC" };
    const at = new Date("2026-01-03T09:00Z");
    expect(clock(expand({ ...cut, rule: endBefore(cut.rule, at) }, cut.start, new Date("2027-01-01")))).toEqual(["2026-01-01T09:00", "2026-01-02T09:00"]);
    expect(rest(cut, at)).toContain("COUNT=3");
    expect(toOutlook({ rule: "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=4", start: new Date("2026-01-05T09:00Z"), timezone: "UTC" })).toEqual({
      pattern: { type: "weekly", interval: 1, daysOfWeek: ["monday", "wednesday"], firstDayOfWeek: "monday" }, range: { type: "numbered", startDate: "2026-01-05", numberOfOccurrences: 4, recurrenceTimeZone: "UTC" },
    });
    expect(toOutlook({ rule: "FREQ=MONTHLY;BYDAY=2TU", start: new Date("2026-01-13T09:00Z"), timezone: "UTC" })).toMatchObject({ pattern: { type: "relativeMonthly", index: "second", daysOfWeek: ["tuesday"] } });
  });
});

describe("what Google and Microsoft say", () => {
  test("one event reads the same from both", () => {
    const google = fromGoogle({ id: "g1", status: "confirmed", summary: "Team meeting", start: { dateTime: "2026-06-01T12:00:00+03:00", timeZone: "Africa/Cairo" }, end: { dateTime: "2026-06-01T13:00:00+03:00" }, attendees: [{ email: "a@example.com" }], recurrence: ["RRULE:FREQ=WEEKLY"] })!;
    expect(google).toMatchObject({ id: "g1", gone: false, data: { title: "Team meeting", start_at: new Date("2026-06-01T09:00:00Z"), timezone: "Africa/Cairo", all_day: false, attendees: ["a@example.com"], recurrence_rule: "RRULE:FREQ=WEEKLY", event_type: "meeting", busy: true } });
    const outlook = fromOutlook({ id: "o1", type: "singleInstance", subject: "Lunch", body: { content: "<p>With&nbsp;<b>Sam</b></p>" }, start: { dateTime: "2026-06-01T09:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-06-01T10:00:00.0000000", timeZone: "UTC" }, showAs: "free" })!;
    expect(outlook.data).toMatchObject({ title: "Lunch", description: "With Sam", start_at: new Date("2026-06-01T09:00:00Z"), event_type: "break", busy: false });
    expect(fromGoogle({ id: "g2", status: "cancelled" })).toMatchObject({ gone: true });
    expect(fromOutlook({ id: "o2", "@removed": { reason: "deleted" } })).toMatchObject({ gone: true });
    expect(fromGoogle({ id: "g3", start: { date: "2026-06-01" }, end: { date: "2026-06-02" } })?.data).toMatchObject({ title: "(untitled)", all_day: true });
  });
  test("a whole day has no hour, and Outlook gets the clock of the event", () => {
    const e = { id: "x", title: "Off", description: null, start_at: MONDAY, end_at: addDays(MONDAY, 1), timezone: "Africa/Cairo", all_day: true, location: null, attendees: [], recurrence_rule: null, recurrence_end: null, status: "confirmed", visibility: "default", event_type: "other", busy: true };
    expect(bodyFor("google", e, "UTC")).toMatchObject({ start: { date: "2026-06-01" }, end: { date: "2026-06-02" } });
    expect(bodyFor("outlook", { ...e, all_day: false, end_at: new Date("2026-06-01T01:00:00Z") }, "UTC")).toMatchObject({ start: { dateTime: "2026-06-01T03:00:00", timeZone: "Africa/Cairo" } });
  });
});

describe("time", () => {
  let h: Harness;
  const env = environment();
  const before = Object.fromEntries(OURS.map((k) => [k, process.env[k]]));
  const kit = books(() => h);
  const { act, done, refused } = kit.runner("time");
  beforeAll(async () => { h = await startApp(); });
  beforeEach(async () => {
    env.start();
    for (const key of OURS) delete process.env[key];
    Object.assign(process.env, { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "sec", TIME_RETRY_MS: "1", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "" });
    await h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    for (const key of OURS) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    await h.app.close();
  });

  const card = (organization_id: string, data: Partial<Prisma.calendar_connectionsUncheckedCreateInput> = {}): Promise<calendar_connections> =>
    h.db.calendar_connections.create({ data: { organization_id, provider: "google", external_calendar_id: "primary", primary_email: "owner@example.com", access_token: encryptString("live"), refresh_token: encryptString("again"), access_token_expires_at: new Date(Date.now() + HOUR), ...data } });
  let number = 0;
  const event = (organization_id: string, event_type: string, start: string | Date, minutes: number, data: Partial<Prisma.time_eventsUncheckedCreateInput> = {}) => {
    const start_at = new Date(start);
    return h.db.time_events.create({ data: { organization_id, provider: "google", external_id: `ext-${++number}`, title: event_type, event_type, start_at, end_at: new Date(start_at.getTime() + minutes * 60_000), ...data } });
  };
  const settings = (org: string, data: object) => h.app.get(TimeSettingsStore).save(org, data);
  /** Google takes what it is given and gives each new event the next number. The AI is down. */
  const google = (items: Row[] = [], more: Row = {}) => {
    let made = 0;
    return fake(({ path, body }) => {
      if (path.includes("chat/completions")) return { status: 500, error: { message: "down" } };
      if (!path.includes("/events")) return { id: "owner@example.com", summary: "Owner", timeZone: "UTC" };
      if (body?.summary !== undefined) return { id: path.endsWith("/events") ? `new-${++made}` : decodeURIComponent(path.split("/").at(-1)!) };
      return { items, nextSyncToken: "mark", ...more };
    });
  };

  describe("hours and tasks", () => {
    test("the hours of a week, by kind, person and day", async () => {
      const { b, org, user } = await h.signedIn();
      const at = momentIn(isoDay(new Date()), "00:00", "UTC");
      const own = { organization_id: org.id, user_id: user.id, started_at: at, ended_at: new Date(at.getTime() + 2 * HOUR) };
      await h.db.time_entries.createMany({ data: [{ ...own, billable: true }, { ...own, category: "internal" }, { ...own, started_at: addDays(at, -30), ended_at: addDays(at, -29) }] });
      const r = await done(b, "get_stats", { days: 7 });
      expect(r).toMatchObject({ window_days: 7, total_hours: 4, billable_hours: 2, billable_pct: 50, hours_by_category: { billable: 2, internal: 2 }, by_employee: [{ employee: "User", hours: 4, billable_hours: 2 }] });
      expect(r.daily).toHaveLength(7);
      expect(r.daily.at(-1)).toEqual({ date: isoDay(new Date()), hours: 4 });
      // Somebody of the team sees only what is theirs.
      const staff = await h.signedIn("s@example.com", "USER", org.id);
      expect(await done(staff.b, "get_stats")).toMatchObject({ window_days: 14, total_hours: 0 });
      const other = await h.signedIn("o@example.com");
      expect(await done(other.b, "get_stats")).toMatchObject({ total_hours: 0, by_employee: [] });
    });

    test("time is written down by length, at most a day of it", async () => {
      const { org, b: boss } = await h.signedIn();
      const { b, user } = await h.signedIn("s@example.com", "USER", org.id);
      expect(await done(b, "log_time", { hours: 1.5, note: "Standup" })).toMatchObject({ status: "ok", minutes: 90, category: "internal" });
      expect(await h.db.time_entries.findFirstOrThrow()).toMatchObject({ user_id: user.id, description: "Standup", billable: false, employee_id: null });
      expect(await done(b, "log_time", { hours: 30, category: "billable", entry_date: "2026-06-01" })).toMatchObject({ minutes: 1440, category: "billable" });
      expect(await h.db.time_entries.findFirstOrThrow({ where: { category: "billable" } })).toMatchObject({ billable: true, started_at: MONDAY, ended_at: addDays(MONDAY, 1) });
      for (const input of [{ minutes: 0 }, {}, { hours: -2 }]) await refused(b, "log_time", input, "INVALID_DURATION");

      // A person without a login has hours too, but only somebody who runs the team writes them.
      const e = await h.db.hr_employees.create({ data: { organization_id: org.id, name: "Mona" } });
      await refused(b, "log_time", { minutes: 60, employee_id: e.id }, "permission_denied");
      await refused(boss, "log_time", { minutes: 60, employee_id: "nobody" }, "not_found");
      await done(boss, "log_time", { minutes: 60, employee_id: e.id });
      expect((await done(boss, "get_stats")).by_employee).toContainEqual({ employee: "Mona", hours: 1, billable_hours: 0 });
      const list = await boss.get("/api/time/entries").expect(200);
      expect(list.body.by_person).toContainEqual({ name: "Mona", minutes: 60 });
    });

    test("the next tasks, by weight and by how close they are", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const calls = kit.says("Because it is late.");
      await h.db.work_tasks.createMany({ data: [
        { organization_id: org.id, title: "Low later", priority: "low", due_at: addDays(new Date(), 30) }, { organization_id: org.id, title: "Urgent late", priority: "urgent", due_at: addDays(new Date(), -1) },
        { organization_id: org.id, title: "Normal soon", priority: "normal", due_at: addDays(new Date(), 3) }, { organization_id: org.id, title: "Finished", priority: "urgent", status: "done" },
      ] });
      const r = await done(b, "suggest_tasks", { limit: 2 });
      expect(r.tasks.map((t: Row) => [t.title, t.score])).toEqual([["Urgent late", 7], ["Normal soon", 3]]);
      expect(calls).toHaveLength(0);
      expect(await done(b, "suggest_tasks", { with_rationale: true })).toMatchObject({ rationale: "Because it is late.", ai_failure: false });
    });

    test("plans for a day and a project, and a question", async () => {
      const { b, org } = await h.signedIn("user@example.com", "MANAGER");
      await h.db.work_tasks.create({ data: { organization_id: org.id, title: "Ship it", priority: "high" } });
      const calls = kit.says({ blocks: [{ task: "Ship it", hours: 3, start: "09:00" }, "junk"], total_hours: 3, notes: "ok" });
      expect(await done(b, "generate_daily_plan", { capacity_hours: 40 })).toMatchObject({ capacity_hours: 16, blocks: [{ task: "Ship it", hours: 3, start: "09:00" }], total_hours: 3, notes: "ok", ai_failure: false });
      expect(JSON.stringify(calls[0].body)).toContain("Ship it");

      await refused(b, "breakdown_project", {}, "MISSING_PROJECT");
      kit.says({ subtasks: [{ title: "Design", estimate_hours: 8 }, { title: "Build", estimate_hours: 16 }], total_estimate_hours: 24 });
      expect(await done(b, "breakdown_project", { project: "New app", budget_hours: 24 })).toMatchObject({ subtask_count: 2, total_estimate_hours: 24 });

      await refused(b, "chat", { message: " " }, "MISSING_MESSAGE");
      kit.says("Two hours in the morning.");
      expect(await done(b, "chat", { message: "How do I plan my day?" })).toMatchObject({ reply: "Two hours in the morning." });

      kit.says({ assessment: "Fine", over_utilized: [], under_utilized: ["User"], recommendations: ["Rest"] });
      await done(b, "log_time", { hours: 8 });
      expect(await done(b, "analyze_workload")).toMatchObject({ workload: { window_days: 7, capacity_hours_per_employee: 56, employees: [{ employee: "User", hours: 8, utilization_pct: 14.3 }] }, assessment: "Fine", recommendations: ["Rest"] });
      kit.says(null);
      expect(await done(b, "generate_daily_plan")).toMatchObject({ capacity_hours: 8, blocks: [], total_hours: null, ai_failure: true });
    });

    test("a closed section and the calendar of the owner stay closed", async () => {
      const { b, org } = await h.signedIn("user@example.com", "MANAGER");
      for (const action of ["get_dashboard", "sync_calendars"]) await refused(b, action, {}, "permission_denied");
      await b.get("/api/time/planner/settings").expect(403);
      await kit.off(org.id, "time");
      expect((await act(b, "get_stats")).status).toBe(403);
      await b.get("/api/time/calendar?from=2026-06-01&to=2026-06-30").expect(403);
    });
  });

  describe("connecting", () => {
    test("Google sends the owner back and the calendar is there", async () => {
      const { b, org, user } = await h.signedIn();
      await refused(b, "connect_calendar", { provider: "icloud" }, "INVALID_PROVIDER");
      await refused(b, "connect_calendar", { provider: "outlook" }, "MISSING_EXTERNAL_CREDS");
      const { authorization_url, state } = await done(b, "connect_calendar", { provider: "google" });
      expect(authorization_url).toContain(encodeURIComponent("/api/time/calendar/google/callback"));
      fake(({ path }) => (path.includes("token") ? { access_token: "a", refresh_token: "r", expires_in: 3600 } : { id: "me@example.com", summary: "Mine", timeZone: "Africa/Cairo" }));
      const back = (query: string) => b.get(`/api/time/calendar/google/callback?${query}`).expect(302).then((r) => r.headers.location);
      expect(await back("error=access_denied")).toBe("/time?calendar=user_cancelled#planner");
      expect(await back("code=c&state=wrong")).toBe("/time?calendar=INVALID_STATE#planner");
      expect(await back(`code=c&state=${state}`)).toBe("/time?calendar=connected#planner");
      // The same answer cannot be used twice.
      expect(await back(`code=c&state=${state}`)).toBe("/time?calendar=INVALID_STATE#planner");
      const made = await h.db.calendar_connections.findFirstOrThrow({ where: { organization_id: org.id } });
      expect(made).toMatchObject({ primary_email: "me@example.com", connected_by: user.id, is_active: true });
      expect(made.access_token).not.toBe("a");
      const { connections } = await done(b, "get_dashboard");
      expect(connections).toEqual([expect.objectContaining({ provider: "google", needs_reconnect: false })]);
      expect(JSON.stringify(connections)).not.toContain("access_token");

      await event(org.id, "meeting", addDays(new Date(), 1), 60);
      await b.del(`/api/time/planner/connections/${made.id}`).expect(200);
      expect(await h.db.calendar_connections.findUniqueOrThrow({ where: { id: made.id } })).toMatchObject({ is_active: false, access_token: null, refresh_token: null });
      expect(await h.db.time_events.count()).toBe(0);
      await refused(b, "create_event", { title: "x", start_at: "2027-01-05T09:00", end_at: "2027-01-05T10:00" }, "NO_CALENDAR_CONNECTED");
    });

    test("the answer is only for the person who asked", async () => {
      const { b, org } = await h.signedIn();
      const { state } = await done(b, "connect_calendar", { provider: "google" });
      const second = await h.signedIn("second@example.com", "ADMIN", org.id);
      const res = await second.b.get(`/api/time/calendar/google/callback?code=c&state=${state}`).expect(302);
      expect(res.headers.location).toContain("INVALID_STATE");
      expect(await h.db.calendar_connections.count()).toBe(0);
    });
  });

  describe("sync", () => {
    const sync = (c: calendar_connections, initial = true): Promise<Row> => h.app.get(CalendarSync).sync(c.id, initial);
    const fresh = (c: calendar_connections) => h.db.calendar_connections.findUniqueOrThrow({ where: { id: c.id } });

    test("a lost key is shown and said once, not left at syncing", async () => {
      const { org, b } = await h.signedIn();
      const c = await card(org.id, { access_token_expires_at: new Date(Date.now() - HOUR), refresh_token: null });
      const calls = google();
      for (let i = 0; i < 3; i++) expect((await sync(c)).reason_code).toBe("AUTH_FAILED");
      expect(calls).toHaveLength(0);
      expect(await fresh(c)).toMatchObject({ sync_status: "auth_failed", last_sync_error: expect.any(String) });
      expect(await kit.told("time_calendar_auth_failed")).toBe(1);
      expect((await done(b, "get_dashboard")).connections[0]).toMatchObject({ needs_reconnect: true });
    });

    test("a refused renewal is a lost key, and a bad moment of Google is not", async () => {
      const { org } = await h.signedIn();
      const c = await card(org.id, { access_token_expires_at: new Date(Date.now() - HOUR) });
      fake(() => ({ status: 503 }));
      expect((await sync(c)).reason_code).toBe("SYNC_FAILED");
      fake(() => ({ status: 400, error: "invalid_grant" }));
      expect((await sync(c)).reason_code).toBe("AUTH_FAILED");
    });

    test("a pull that failed is never called good, and a good one clears the complaint", async () => {
      const { org } = await h.signedIn();
      const c = await card(org.id);
      fake(() => ({ status: 500, error: { message: "backend error" } }));
      expect((await sync(c)).reason_code).toBe("SYNC_FAILED");
      expect(await fresh(c)).toMatchObject({ sync_status: "error", last_sync_error: expect.stringContaining("backend error") });
      google();
      expect(await sync(c)).toMatchObject({ status: "ok" });
      expect(await fresh(c)).toMatchObject({ sync_status: "ok", last_sync_error: null, sync_token: "mark" });
    });

    test("told to slow down, we wait and ask again, three times", async () => {
      const { org } = await h.signedIn();
      const c = await card(org.id);
      const calls = fake(() => ({ status: 429, error: { message: "quota" } }));
      expect((await sync(c)).reason_code).toBe("RATE_LIMITED");
      expect(calls).toHaveLength(4);
      expect((await fresh(c)).sync_status).toBe("rate_limited");
      let asked = 0;
      const start = addDays(new Date(), 1);
      fake(() => (++asked === 1 ? { status: 429 } : { items: [{ id: "e1", status: "confirmed", summary: "Design review", start: { dateTime: start.toISOString() }, end: { dateTime: new Date(start.getTime() + HOUR).toISOString() } }], nextSyncToken: "t1" }));
      expect(await sync(c)).toMatchObject({ status: "ok", events_upserted: 1, sync_mode: "initial" });
      expect(await fresh(c)).toMatchObject({ sync_status: "ok", sync_token: "t1" });
    });

    test("only what changed, and everything again when Google forgot where we were", async () => {
      const { org } = await h.signedIn();
      const c = await card(org.id, { sync_token: "old" });
      const gone = await event(org.id, "meeting", addDays(new Date(), 2), 60, { created_at: addDays(new Date(), -1) });
      const calls = fake(({ query }) => (query.get("syncToken") ? { status: 410 } : { items: [], nextSyncToken: "new" }));
      expect(await sync(c, false)).toMatchObject({ status: "ok", sync_mode: "initial", events_deleted: 1 });
      expect(calls.map((q) => q.query.get("syncToken"))).toEqual(["old", null]);
      expect(await h.db.time_events.findUnique({ where: { id: gone.id } })).toBeNull();

      const kept = await event(org.id, "deep_work", addDays(new Date(), 3), 60, { external_id: "k", created_by_source: "owner" });
      fake(() => ({ items: [{ id: "k", summary: "Renamed", start: { dateTime: kept.start_at.toISOString() }, end: { dateTime: kept.end_at.toISOString() } }], nextSyncToken: "newer" }));
      expect(await sync(await fresh(c), false)).toMatchObject({ sync_mode: "delta", events_upserted: 1, events_deleted: 0 });
      // The kind somebody chose here is not guessed again.
      expect(await h.db.time_events.findUniqueOrThrow({ where: { id: kept.id } })).toMatchObject({ title: "Renamed", event_type: "deep_work" });
    });

    test("a turn that was called off or moved there is not shown at its old time", async () => {
      const { org } = await h.signedIn();
      const c = await card(org.id);
      const first = momentIn(isoDay(addDays(new Date(), 1)), "09:00", "UTC");
      const at = (n: number, hour = 0) => ({ dateTime: new Date(addDays(first, n).getTime() + hour * HOUR).toISOString() });
      google([
        { id: "s_1", status: "cancelled", recurringEventId: "s", originalStartTime: at(1) },
        { id: "s_2", summary: "Standup later", recurringEventId: "s", originalStartTime: at(2), start: at(2, 5), end: at(2, 6) },
        { id: "s", summary: "Standup", recurrence: ["RRULE:FREQ=DAILY;COUNT=4"], start: at(0), end: at(0, 1) },
      ]);
      await sync(c);
      const seen = await h.app.get(CalendarEvents).window(org.id, first, addDays(first, 10));
      expect(seen.map((e) => [e.title, e.start_at])).toEqual([["Standup", at(0).dateTime], ["Standup later", at(2, 5).dateTime], ["Standup", at(3).dateTime]]);
    });
  });

  describe("events", () => {
    const list = async (b: Awaited<ReturnType<Harness["signedIn"]>>["b"], from: Date, days = 7): Promise<Row[]> => (await done(b, "list_events", { start: from.toISOString(), end: addDays(from, days).toISOString() })).events;
    // A Monday at least a week away.
    const next = addDays(mondayOf(new Date(), "UTC"), 14);
    const nine = (n = 0, hour = 9) => new Date(addDays(next, n).getTime() + hour * HOUR).toISOString();

    test("Google first, then ours, with the usual reminders", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id);
      const calls = google();
      const r = await done(b, "create_event", { title: "Pitch", start_at: nine(), end_at: nine(0, 10), event_type: "meeting", attendees: ["a@example.com"] });
      expect(r).toMatchObject({ status: "ok", external_id: "new-1", conflicts: [] });
      expect(r.reminders_scheduled.map((m: Row) => m.minutes_before)).toEqual([60, 30, 10]);
      expect(calls[0]).toMatchObject({ auth: "Bearer live", body: { summary: "Pitch", start: { dateTime: nine() } } });
      expect(calls[0].query.get("sendUpdates")).toBe("all");

      // Both ends of a clash are told, and it can be forbidden.
      const second = await done(b, "create_event", { title: "Call", start_at: new Date(Date.parse(nine()) + HOUR / 2).toISOString(), end_at: nine(0, 11) });
      expect(second.conflicts).toEqual([expect.objectContaining({ title: "Pitch" })]);
      expect((await list(b, next)).map((e) => [e.title, e.has_conflict])).toEqual([["Pitch", true], ["Call", true]]);
      await refused(b, "create_event", { title: "No", start_at: nine(), end_at: nine(0, 10), enforce_no_conflict: true }, "HAS_CONFLICTS");

      await refused(b, "create_event", { title: "No", start_at: nine(0, 10), end_at: nine() }, "INVALID_TIMES");
      await refused(b, "create_event", { title: "No", start_at: nine(), end_at: nine(0, 10), recurrence_rule: "every day" }, "INVALID_RECURRENCE");
      await refused(b, "list_events", { start: nine(), end: nine(120) }, "RANGE_TOO_LARGE");
      // What Google refuses is not in our copy.
      fake(() => ({ status: 403, error: { message: "no" } }));
      const count = await h.db.time_events.count();
      await refused(b, "create_event", { title: "No", start_at: nine(3), end_at: nine(3, 10) }, "PROVIDER_WRITE_FAILED");
      expect(await h.db.time_events.count()).toBe(count);
    });

    test("one turn, the rest, or all of a series", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id);
      const calls = google();
      await done(b, "create_event", { title: "Standup", start_at: nine(), end_at: nine(0, 10), recurrence_rule: "FREQ=DAILY;COUNT=5" });
      const turns = await list(b, next);
      expect(turns).toHaveLength(5);
      await refused(b, "update_event", { id: turns[1].id, title: "x" }, "RECURRENCE_SCOPE_REQUIRED");
      await refused(b, "update_event", { id: turns[1].id, recurrence_scope: "this_instance" }, "NO_FIELDS_TO_UPDATE");
      await refused(b, "update_event", { id: "nothing", title: "x" }, "EVENT_NOT_FOUND");

      calls.length = 0;
      await done(b, "update_event", { id: turns[1].id, recurrence_scope: "this_instance", start_at: nine(1, 14) });
      expect(calls[0].path).toMatch(/new-1_\d{8}T090000Z$/);
      expect((await list(b, next)).map((e) => e.start_at)).toEqual([nine(), nine(1, 14), nine(2), nine(3), nine(4)]);

      await done(b, "delete_event", { id: turns[2].id, recurrence_scope: "this_instance" });
      expect(await list(b, next)).toHaveLength(4);

      const split = await done(b, "update_event", { id: turns[3].id, recurrence_scope: "this_and_future", title: "Standup, new" });
      expect(split.new_series_id).toBeTruthy();
      expect((await list(b, next)).map((e) => e.title)).toEqual(["Standup", "Standup", "Standup, new", "Standup, new"]);

      await done(b, "delete_event", { id: turns[0].id, recurrence_scope: "entire_series" });
      expect((await list(b, next)).map((e) => e.title)).toEqual(["Standup, new", "Standup, new"]);
    });

    test("everything with a date is on one calendar", async () => {
      const { b, org, user } = await h.signedIn();
      const staff = await h.signedIn("s@example.com", "USER", org.id);
      const at = new Date(nine());
      const own = { organization_id: org.id };
      await h.db.work_tasks.createMany({ data: [{ ...own, title: "Task", due_at: at, assignee_id: user.id }, { ...own, title: "Dropped", due_at: at, status: "cancelled" }] });
      await event(org.id, "meeting", at, 60, { title: "Event", external_id: "same" });
      await h.db.meetings.createMany({ data: [{ ...own, title: "Known", started_at: at, external_id: "same" }, { ...own, title: "Meeting", started_at: at, external_id: "other" }] });
      await h.db.legal_documents.create({ data: { ...own, title: "Rent", content: "x", status: "active", ends_on: next } });
      const range = `from=${isoDay(next)}&to=${isoDay(addDays(next, 7))}`;
      const { body } = await b.get(`/api/time/calendar?${range}`).expect(200);
      expect(body.items.map((i: Row) => [i.type, i.title]).sort()).toEqual([["deadline", "Rent"], ["event", "Event"], ["meeting", "Meeting"], ["task", "Task"]]);
      expect(body.items.find((i: Row) => i.type === "task")).toMatchObject({ person: "User", priority: "normal", status: "todo" });
      const seen = await staff.b.get(`/api/time/calendar?${range}`).expect(200);
      expect(seen.body.items.map((i: Row) => i.type).sort()).toEqual(["meeting", "meeting", "task"]);
      await b.get("/api/time/calendar?from=x&to=y").expect(422);
    });
  });

  describe("planning", () => {
    const next = addDays(mondayOf(new Date(), "UTC"), 14);

    test("free time is counted inside the working hours, with a pause on both sides", async () => {
      const { b, org } = await h.signedIn();
      await refused(b, "suggest_free_slots", { duration_minutes: 60 }, "NO_CALENDARS_CONNECTED");
      await card(org.id);
      await refused(b, "suggest_free_slots", { duration_minutes: 5 }, "INVALID_DURATION");
      await refused(b, "suggest_free_slots", { duration_minutes: 60, search_start: next.toISOString(), search_end: addDays(next, 45).toISOString() }, "SEARCH_WINDOW_TOO_LARGE");
      await event(org.id, "meeting", new Date(next.getTime() + 10 * HOUR), 60);
      google();
      const input = { duration_minutes: 60, buffer_minutes: 0, search_start: next.toISOString(), search_end: addDays(next, 1).toISOString() };
      const r = await done(b, "suggest_free_slots", { ...input, count: 5 });
      // The AI is down: the count alone still answers, in order.
      expect(r).toMatchObject({ ai_failure: true });
      expect(r.slots.map((s: Row) => s.start_at.slice(11, 16))).toEqual(["09:00", "11:00", "12:00", "13:00", "14:00"]);
      kit.says({ ranked: [{ index: 3, focus_score: 0.9, reasoning: "Quiet" }, { index: 99 }, { index: 3 }] });
      expect((await done(b, "suggest_free_slots", input)).slots).toEqual([expect.objectContaining({ rank: 1, focus_score: 0.9, reasoning: "Quiet" })]);
      // Saturday has no working hours.
      expect(await done(b, "suggest_free_slots", { ...input, search_start: addDays(next, 5).toISOString(), search_end: addDays(next, 6).toISOString() })).toMatchObject({ slots: [], hint: { reason: "no_windows" } });
    });

    test("a planned week waits for a yes and is put in the calendar once", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id);
      google();
      await refused(b, "suggest_time_blocks", { week_start: isoDay(addDays(next, 1)) }, "WEEK_START_NOT_MONDAY");
      const plan = await done(b, "suggest_time_blocks", { week_start: isoDay(next) });
      expect(plan.blocks.length).toBeGreaterThan(5);
      expect(new Set(plan.blocks.map((x: Row) => x.event_type))).toContain("deep_work");
      expect(await h.db.time_events.count()).toBe(0);
      expect((await done(b, "get_dashboard")).pending_block_proposals).toEqual([expect.objectContaining({ proposal_id: plan.proposal_id })]);
      expect((await b.get(`/api/time/planner/weeks/${plan.proposal_id}`).expect(200)).body.blocks).toHaveLength(plan.blocks.length);
      const input = { mode: "approve", proposal_id: plan.proposal_id, temp_ids: plan.blocks.slice(0, 2).map((x: Row) => x.temp_id) };
      const answers = await Promise.all([act(b, "suggest_time_blocks", input), act(b, "suggest_time_blocks", input)]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 422]);
      expect(await h.db.time_events.count()).toBe(2);

      const again = await done(b, "suggest_time_blocks", { week_start: isoDay(next) });
      await b.post(`/api/time/planner/weeks/${again.proposal_id}/dismiss`).expect(200);
      await b.post(`/api/time/planner/weeks/${again.proposal_id}/dismiss`).expect(422);
    });

    test("settings are kept only when they make sense", async () => {
      const { b } = await h.signedIn();
      expect((await b.get("/api/time/planner/settings").expect(200)).body).toMatchObject({ ai_auto: false, default_reminder_offsets_min: [60, 30, 10], reminder_channels_enabled: { whatsapp: false } });
      const bad = [{ working_hours: { mon: { start: "17:00", end: "09:00" } } }, { target_ratios: { deep_work_pct: 90, admin_pct: 20, meetings_pct: 0, break_pct: 0, personal_pct: 0 } }, { reminder_channels_enabled: { whatsapp: true } }, { default_reminder_offsets_min: [0] }];
      for (const body of bad) await b.put("/api/time/planner/settings", body).expect(422);
      expect((await b.put("/api/time/planner/settings", { default_reminder_offsets_min: [15], ai_auto: true }).expect(200)).body).toMatchObject({ default_reminder_offsets_min: [15], ai_auto: true });
    });
  });

  describe("the weekly review", () => {
    let org: string;
    const review = () => h.app.get(CalendarReview);
    const who = () => ({ organizationId: org, me: null });
    const found = async (): Promise<Row> => (await review().reschedule(who(), { week_start: MONDAY.toISOString(), dry_run: true }, false)) as Row;
    const report = async (week_start: Date, data: object) => h.db.time_reports.create({ data: { organization_id: org, week_start, week_end: addDays(week_start, 7), totals: {}, ratios: {}, patterns: {}, ...data } });
    beforeEach(async () => {
      org = (await h.signedIn()).org.id;
      await card(org);
      fake(() => ({ status: 500 }));
    });

    test("meetings without a gap are one thing to say, and with gaps nothing", async () => {
      for (const hour of ["09:00", "10:00", "11:00"]) await event(org, "meeting", `2026-06-01T${hour}:00Z`, 60);
      expect(await found()).toMatchObject({ issue_types: ["back_to_back"], issues_detected: 1 });
      await h.db.time_events.deleteMany();
      for (const hour of ["08:00", "09:30", "11:00"]) await event(org, "meeting", `2026-06-01T${hour}:00Z`, 60);
      expect((await found()).issue_types).toEqual([]);
    });
    test("three hours of focus need a break after them", async () => {
      await event(org, "deep_work", "2026-06-02T09:00:00Z", 180);
      expect((await found()).issue_types).toEqual(["missing_break"]);
      await event(org, "break", "2026-06-02T12:00:00Z", 30);
      expect((await found()).issue_types).toEqual([]);
    });
    test("a lone meeting is only a problem beside a busy half", async () => {
      await event(org, "meeting", "2026-06-03T15:00:00Z", 30);
      expect((await found()).issue_types).toEqual([]);
      for (const hour of ["09:00", "10:30"]) await event(org, "meeting", `2026-06-03T${hour}:00Z`, 60);
      expect((await found()).issue_types).toEqual(["isolated_meeting"]);
    });
    test("focus at a bad hour is said only when we know the hours", async () => {
      await event(org, "deep_work", "2026-06-02T09:00:00Z", 60);
      expect((await found()).issue_types).toEqual([]);
      const cell = (day_of_week: string, hour_start: number) => ({ day_of_week, hour_start, hour_end: hour_start + 1 });
      for (let i = 1; i <= 4; i++) await report(addDays(mondayOf(new Date(), "UTC"), -7 * i), { patterns: { peak_productive_windows: [cell("monday", 10), cell("monday", 11), cell("wednesday", 14), ...(i === 1 ? [cell("tuesday", 9)] : [])] } });
      expect((await found()).issue_types).toEqual(["poor_focus_alignment"]);
    });
    test("the map of good hours comes from the reports, and before them from the calendar", async () => {
      const at = momentIn(isoDay(addDays(mondayOf(new Date(), "UTC"), -7)), "10:00", "UTC");
      await event(org, "deep_work", at, 60);
      expect(await h.app.get(TimePlanner).heatmap(org)).toMatchObject({ source: "time_events", top: [{ day_of_week: "monday", hour_start: 10 }] });
      for (let i = 1; i <= 3; i++) await report(addDays(mondayOf(new Date(), "UTC"), -7 * i), { patterns: { peak_productive_windows: [{ day_of_week: "monday", hour_start: 8, hour_end: 9 }] } });
      expect(await h.app.get(TimePlanner).heatmap(org)).toMatchObject({ source: "time_reports", top: [{ day_of_week: "monday", hour_start: 8 }] });
    });

    test("a clash is found once, suggested once, and moved with one yes", async () => {
      const monday = addDays(mondayOf(new Date(), "UTC"), 14);
      const at = (hour: number) => new Date(monday.getTime() + hour * HOUR);
      const first = await event(org, "meeting", at(9), 60, { title: "One" });
      await event(org, "meeting", at(9.5), 60, { title: "Two" });
      const run = (await review().reschedule(who(), { week_start: monday.toISOString() }, false)) as Row;
      expect(run).toMatchObject({ issues_detected: 1, proposals: [{ issue_type: "hard_conflict", recommendation: { action: "move", target_event_id: first.id } }] });
      const again = (await review().reschedule(who(), { week_start: monday.toISOString() }, false)) as Row;
      expect(again).toMatchObject({ idempotent: true, run_id: run.run_id });
      expect(await h.db.reschedule_proposals.count()).toBe(1);
      expect(await kit.told("time_reschedule_digest")).toBe(1);

      google();
      const { b } = await h.signedIn("boss@example.com", "ADMIN", org);
      const [p] = (await done(b, "get_dashboard")).pending_reschedule_proposals;
      expect(p).toMatchObject({ severity: "high", events: ["One", "Two"] });
      await done(b, "apply_reschedule_proposal", { proposal_id: p.proposal_id });
      expect((await h.app.get(CalendarEvents).window(org, monday, addDays(monday, 7))).some((e) => e.has_conflict)).toBe(false);
      await refused(b, "apply_reschedule_proposal", { proposal_id: p.proposal_id }, "EXPIRED_PROPOSAL");
      await refused(b, "reject_reschedule_proposal", { proposal_id: "none" }, "PROPOSAL_NOT_FOUND");
    });

    test("the report compares with the week before, and says when there is none", async () => {
      await event(org, "meeting", "2026-06-01T09:00:00Z", 120);
      const first = (await review().report(who(), { week_start: MONDAY.toISOString() }, false)) as Row;
      expect(first.patterns).toMatchObject({ meetings_vs_last_week_delta_pct: null, deep_work_vs_last_week_delta_pct: null });
      expect(await kit.told("time_report")).toBe(1);
      // No mail server here, so nobody is told that it was mailed.
      expect((await h.db.time_reports.findFirstOrThrow()).channels_delivered).toEqual({ dashboard: true, email: false });
      expect(await review().report(who(), { week_start: MONDAY.toISOString() }, false)).toMatchObject({ idempotent: true });
      await h.db.time_reports.deleteMany();
      await report(addDays(MONDAY, -7), { ratios: { meetings_pct: 40, deep_work_pct: 20 } });
      expect(((await review().report(who(), { week_start: MONDAY.toISOString() }, false)) as Row).patterns).toMatchObject({ meetings_vs_last_week_delta_pct: 60, deep_work_vs_last_week_delta_pct: -20 });
    });

    test("the week is looked at on its own once, and without the AI until it is switched on", async () => {
      await event(org, "meeting", "2026-06-01T09:00:00Z", 60);
      await event(org, "meeting", "2026-06-01T09:30:00Z", 60);
      const calls = google();
      const now = new Date("2026-06-01T07:00:00Z");
      await review().weekly(new Date("2026-06-01T03:00:00Z"));
      expect(await h.db.reschedule_proposals.count()).toBe(0);
      await review().weekly(now);
      await review().weekly(now);
      expect(await h.db.reschedule_proposals.count()).toBe(1);
      expect(calls.filter((c) => c.path.includes("chat/completions"))).toHaveLength(0);
      await review().weekly(new Date("2026-06-07T09:00:00Z"));
      expect(await h.db.time_reports.count()).toBe(1);
    });
  });

  describe("reminders", () => {
    const soon = () => new Date(Date.now() + 30 * 60_000);
    const send = (org: string): Promise<Row> => h.app.get(CalendarReminders).send(org) as Promise<Row>;
    const remind = (organization_id: string, event_id: string, occurrence_at: Date, data: Partial<Prisma.time_remindersUncheckedCreateInput> = {}) =>
      h.db.time_reminders.create({ data: { organization_id, event_id, occurrence_at, minutes_before: 30, channels: ["dashboard", "email"], scheduled_for: new Date(Date.now() - 1000), ...data } });

    test("the same reminder goes out once, also when two rounds run", async () => {
      const { org } = await h.signedIn();
      const e = await event(org.id, "meeting", soon(), 60, { title: "Pitch", location: "Room 2" });
      const row = await remind(org.id, e.id, e.start_at);
      const calls = google();
      await Promise.all([send(org.id), send(org.id)]);
      await h.app.get(CalendarReminders).tick();
      expect((await h.db.notifications.findMany({ where: { type: "time_reminder" } })).length).toBe(1);
      expect(calls).toHaveLength(0);
      expect(await h.db.time_reminders.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ delivered: true });
      const lines = await h.db.time_reminder_deliveries.findMany({ orderBy: { channel: "asc" } });
      expect(lines.map((l) => [l.channel, l.status])).toEqual([["dashboard", "sent"], ["email", "skipped"]]);
      // Even if somebody opens it again, a channel that said it does not say it twice.
      await h.db.time_reminders.update({ where: { id: row.id }, data: { delivered: false } });
      await send(org.id);
      expect(await kit.told("time_reminder")).toBe(1);
    });

    test("too late, or called off, is not said at all", async () => {
      const { org } = await h.signedIn();
      const began = await event(org.id, "meeting", new Date(Date.now() - 20 * 60_000), 60);
      const off = await event(org.id, "meeting", soon(), 60, { status: "cancelled" });
      await remind(org.id, began.id, began.start_at);
      await remind(org.id, off.id, off.start_at);
      await remind(org.id, "deleted", soon());
      expect(await send(org.id)).toMatchObject({ reminders_due: 3, reminders_delivered: 0 });
      expect(await h.db.time_reminders.count({ where: { cancelled: true } })).toBe(3);
      expect(await kit.told("time_reminder")).toBe(0);
    });

    test("WhatsApp goes to the owner's phone when asked for, and is tried again when it failed", async () => {
      const { org } = await h.signedIn();
      await settings(org.id, { owner_phone: "+201000000009", reminder_channels_enabled: { whatsapp: true } });
      await kit.connect(org.id, "whatsapp");
      const e = await event(org.id, "meeting", soon(), 60, { title: "Pitch" });
      const row = await remind(org.id, e.id, e.start_at, { channels: ["whatsapp"] });
      fake(() => ({ status: 400, error: { message: "no", code: 100 } }));
      expect(await send(org.id)).toMatchObject({ reminders_failed: 1 });
      const calls = kit.says();
      expect(await send(org.id)).toMatchObject({ reminders_delivered: 1, channels_summary: { whatsapp: 1 } });
      expect(calls.filter((c) => c.path.includes("facebook"))).toHaveLength(1);
      expect(JSON.stringify(calls.at(-1)!.body)).toContain("Pitch in 30 min");
      expect(await h.db.time_reminders.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ delivered: true, delivery_attempts: 1, all_channels_failed: false });
    });

    test("an event that repeats is announced every time", async () => {
      const { org } = await h.signedIn();
      const start = soon();
      const e = await event(org.id, "meeting", start, 30, { recurrence_rule: "FREQ=DAILY", timezone: "UTC" });
      await remind(org.id, e.id, start);
      await send(org.id);
      const waiting = await h.db.time_reminders.findMany({ where: { delivered: false } });
      expect(waiting.map((r) => [r.minutes_before, r.occurrence_at.getTime() - start.getTime()])).toEqual([[30, DAY]]);
    });
  });
});
