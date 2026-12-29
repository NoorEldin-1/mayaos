import { AppointmentsService, isOpen, zonedMoment } from "../src/business/appointments.service";
import { MonitorService } from "../src/business/monitor.service";
import { RemindersService } from "../src/business/reminders.service";
import { fake, Harness, startApp } from "./harness";

const answer = (content: object) => ({ model: "gpt-4o-mini-2024-07-18", usage: { prompt_tokens: 1000, completion_tokens: 500 }, choices: [{ message: { content: JSON.stringify(content) } }] });
const page = (words: string) => `<html><head><title>Nile Coffee in Cairo</title><meta name="description" content="Fresh coffee roasted every morning in the heart of Cairo since 1990."></head><body><h1>Nile</h1>${words}</body></html>`;
const everyDay = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, ["09:00", "17:00"]]));

describe("Calls, websites and reputation in depth", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    return h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await h.app.close();
  });
  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  const add = async (b: Browser, resource: string, data: object) => (await b.post(`/api/records/${resource}`, data).expect(201)).body;
  const told = (type: string) => h.db.notifications.count({ where: { type } });

  it("knows the clock of the business", () => {
    const day = new Date("2026-06-01T00:00:00Z");
    expect(zonedMoment(day, 9 * 60, "Africa/Cairo")?.toISOString()).toBe("2026-06-01T06:00:00.000Z");
    expect(zonedMoment(day, 9 * 60, "America/New_York")?.toISOString()).toBe("2026-06-01T13:00:00.000Z");
    // On this night New York jumps from two to three.
    expect(zonedMoment(new Date("2026-03-08T00:00:00Z"), 150, "America/New_York")).toBeNull();
    expect(zonedMoment(new Date("2026-03-08T00:00:00Z"), 600, "America/New_York")?.toISOString()).toBe("2026-03-08T14:00:00.000Z");
    const settings = { timezone: "Africa/Cairo", call_hours: { 1: ["09:00", "17:00"] } };
    expect(isOpen(settings, new Date("2026-06-01T06:00:00Z"))).toBe(true);
    expect(isOpen(settings, new Date("2026-06-01T14:00:00Z"))).toBe(false);
    expect(isOpen(settings, new Date("2026-06-02T08:00:00Z"))).toBe(false);
    expect(isOpen({ ...settings, call_hours: null })).toBe(true);
  });

  it("gives one time to one visitor, and keeps the team from double booking", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    await b.put("/api/business-settings", { call_hours: { 1: ["17:00", "09:00"] } }).expect(422);
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, booking_minutes: 60, call_hours: everyDay, timezone: "Africa/Cairo" }).expect(200)).body;
    const { slots } = (await visitor.get(`/api/public/call/${slug}`).expect(200)).body;
    expect(slots.length).toBeGreaterThan(90);
    const person = { name: "Sara", phone: "+20 100 111 2222" };
    const answers = await Promise.all([1, 2, 3].map(() => visitor.post(`/api/public/call/${slug}/book`, { ...person, at: slots[5].at })));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 422, 422]);
    await visitor.post(`/api/public/call/${slug}/book`, { ...person, at: new Date(Date.parse(slots[7].at) + 60_000).toISOString() }).expect(422);
    await visitor.post(`/api/public/call/${slug}/book`, { ...person, phone: "call me", at: slots[7].at }).expect(422);
    expect((await visitor.get(`/api/public/call/${slug}`).expect(200)).body.slots).toHaveLength(slots.length - 1);
    const [row] = (await b.get("/api/records/appointments").expect(200)).body.data;
    expect(row).toMatchObject({ name: "Sara", status: "booked" });
    expect(row.contact_id).toBeTruthy();
    const same = { name: "Omar", starts_at: row.starts_at, ends_at: row.ends_at };
    await b.post("/api/records/appointments", same).expect(422);
    await b.patch(`/api/records/appointments/${row.id}`, { notes: "Bring samples" }).expect(200);
    await b.patch(`/api/records/appointments/${row.id}`, { status: "cancelled" }).expect(200);
    await add(b, "appointments", same);
    await b.patch(`/api/records/appointments/${row.id}`, { status: "booked" }).expect(422);
  });

  it("books during a call only what is free and only with a number", async () => {
    const { b, org } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, booking_minutes: 30 }).expect(200)).body;
    const settings = await h.db.business_settings.findUniqueOrThrow({ where: { organization_id: org.id } });
    const free = await h.app.get(AppointmentsService).free(settings);
    const [slot] = free;
    const later = free.find((s) => s.label.slice(0, 10) > slot.label.slice(0, 10))!;
    const replies: object[] = [{ reply: "Booked!", book: slot.label }, { reply: "Booked!", book: "2030-01-01 03:00", phone: "+20100111222" }, { reply: "Booked for you.", book: slot.label, name: "Omar", action: "end" }, { reply: "Booked for the wrong day.", book: later.label }, { reply: "See you.", book: later.label }, { reply: "Bye.", action: "end" }, { summary: "Booked", wants: "buy", answered: true, clear: true, next: true, missing: "Do you deliver?" }];
    const calls = fake(() => answer(replies.shift() ?? {}));
    const call = (await visitor.post(`/api/public/call/${slug}/start`, { language: "en" }).expect(201)).body;
    const say = async (text: string) => (await visitor.post(`/api/public/calls/${call.id}/say`, { token: call.token, text }).expect(200)).body;
    expect((await say("Tomorrow please")).reply).toContain("name and phone number");
    expect((await say("+20100111222")).reply).toMatch(/not free\. The nearest are .+ at \d\d:\d\d, or .+ at \d\d:\d\d\./);
    expect(await h.db.appointments.count()).toBe(0);
    expect(await say("The first one, I am Omar")).toMatchObject({ reply: expect.stringContaining(slot.label.slice(11)), action: "continue", booked: slot.at.toISOString() });
    expect(await h.db.appointments.findFirst()).toMatchObject({ name: "Omar", phone: "+20100111222", status: "booked" });
    // The model names the wrong day; the caller hears the real one, and choosing again moves the appointment.
    expect((await say("Not that day")).reply).toMatch(new RegExp(` ${Number(later.label.slice(8, 10))} .* at ${later.label.slice(11)}`));
    expect(await h.db.appointments.findMany({ where: { status: "booked" } })).toMatchObject([{ starts_at: later.at }]);
    expect((await say("Yes, thanks")).reply).toBe("See you.");
    expect(await h.db.appointments.count()).toBe(2);
    const heard = JSON.parse(calls.at(-1)!.body.messages[1].content);
    expect(heard).toMatchObject({ already_booked: later.label });
    expect(heard.free_times.find((d: { day: string }) => d.day.startsWith("tomorrow, "))).toBeTruthy();
    expect(heard.free_times[1].times).toContain("14:00 = 2:00 PM");
    await say("Bye");
    expect((await b.get("/api/calls/insights").expect(200)).body).toMatchObject({ total: 1, booked: 1, score: 100, missing: [{ question: "Do you deliver?" }] });
  });

  it("calls back whoever hung up without the time they were promised", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, booking_minutes: 30 }).expect(200)).body;
    const replies: object[] = [{ reply: "When?", name: "Sam", phone: "+20100333444" }, { reply: "I will book you at two.", action: "end" }, { summary: "None was booked", wants: "buy", answered: true, clear: true, next: false, unbooked: "Friday 14:00" }];
    const calls = fake(() => answer(replies.shift() ?? {}));
    const call = (await visitor.post(`/api/public/call/${slug}/start`, { language: "en" }).expect(201)).body;
    for (const text of ["I am Sam, +20100333444", "Friday at two"]) await visitor.post(`/api/public/calls/${call.id}/say`, { token: call.token, text }).expect(200);
    expect(JSON.parse(calls[1].body.messages[1].content).caller).toMatchObject({ name: "Sam", phone: "+20100333444" });
    expect(JSON.parse(calls[2].body.messages[1].content).saved_appointment).toBeNull();
    expect((await b.get("/api/records/tasks").expect(200)).body.data).toMatchObject([{ title: "Sam · +20100333444", notes: "Friday 14:00", priority: "high" }]);
    expect(await told("call_back")).toBe(1);
  });

  it("takes a number when it is closed", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    const { slug } = (await b.put("/api/business-settings", { call_enabled: true, call_hours: {} }).expect(200)).body;
    expect((await visitor.get(`/api/public/call/${slug}`).expect(200)).body).toMatchObject({ open: false, slots: [] });
    await visitor.post(`/api/public/call/${slug}/start`, {}).expect(422);
    await visitor.post(`/api/public/call/${slug}/callback`, { name: "Sara", phone: "0100 111 2222", topic: "Prices" }).expect(200);
    await visitor.post(`/api/public/call/${slug}/callback`, { name: "Sara", phone: "0100 111 2222" }).expect(200);
    expect((await b.get("/api/records/tasks").expect(200)).body.data[0]).toMatchObject({ title: "Sara · 0100 111 2222", priority: "high" });
    expect((await b.get("/api/records/contacts").expect(200)).body.total).toBe(1);
    expect((await b.get("/api/records/calls?outcome=callback").expect(200)).body.total).toBe(2);
    await b.put("/api/business-settings", { call_hours: null }).expect(200);
    expect((await visitor.get(`/api/public/call/${slug}`).expect(200)).body.open).toBe(true);
  });

  it("counts visits and leads by day, shows the catalog, and copies a page", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    fake(() => answer({ title: "Nile", tagline: "Fresh", sections: [{ heading: "Beans", body: "x" }], faq: [{ q: "Open on Friday?", a: "Yes" }, { q: "", a: "" }] }));
    await add(b, "products", { name: "Beans", price: 80 });
    await add(b, "products", { name: "Old", price: 1, active: false });
    const made = (await b.post("/api/website/pages", { brief: "A coffee shop in Cairo", language: "en" }).expect(201)).body;
    const content = { tagline: "Fresh", form: true, sections: [], products: true, color: "green", description: "Coffee", faq: [{ q: "Open?", a: "Yes" }] };
    await b.patch(`/api/records/pages/${made.id}`, { published: true, content: { ...content, color: "url(x)" } }).expect(422);
    await b.patch(`/api/records/pages/${made.id}`, { published: true, content }).expect(200);
    expect((await visitor.get(`/api/public/site/${made.slug}`).expect(200)).body).toMatchObject({ products: [{ name: "Beans", price: 80 }], content: { faq: [{ q: "Open?" }] } });
    expect((await visitor.get(`/api/public/site/${made.slug}/meta`).expect(200)).body).toEqual({ title: "Nile", description: "Coffee" });
    await Promise.all([1, 2, 3].map(() => visitor.get(`/api/public/site/${made.slug}`).expect(200)));
    await visitor.post(`/api/public/site/${made.slug}/leads`, { name: "Sara", phone: "0100" }).expect(201);
    const stats = (await b.get(`/api/website/pages/${made.id}/stats`).expect(200)).body;
    expect(stats).toMatchObject({ views: 4, leads: 1 });
    expect(stats.days.at(-1)).toMatchObject({ views: 4, leads: 1 });
    const copy = (await b.post(`/api/website/pages/${made.id}/copy`).expect(201)).body;
    expect(copy).toMatchObject({ title: "Nile", published: false, views: 0 });
    expect(copy.slug).not.toBe(made.slug);
    const stranger = (await h.signedIn("other@example.com")).b;
    await stranger.get(`/api/website/pages/${made.id}/stats`).expect(404);
    await stranger.post(`/api/website/pages/${made.id}/copy`).expect(404);
  });

  it("says once when a watched website is down, back, or worse", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    let html: string | null = page(`<meta name="viewport" content="x"><a href="tel:+20100">Call</a>${"coffee ".repeat(150)}`);
    jest.spyOn(global, "fetch").mockImplementation(async () => (html ? new Response(html) : new Response("no", { status: 500 })));
    await b.post("/api/website/monitors", { url: "http://127.0.0.1" }).expect(422);
    await member.post("/api/website/monitors", { url: "example.com" }).expect(403);
    await b.post("/api/website/monitors", { url: "example.com" }).expect(201);
    const watched = (await b.post("/api/website/monitors", { url: "example.com" }).expect(201)).body;
    expect((await b.get("/api/website/monitors").expect(200)).body.monitors).toHaveLength(1);
    const monitor = h.app.get(MonitorService);
    const old = () => h.db.site_monitors.updateMany({ data: { checked_at: new Date(Date.now() - 2 * 86_400_000) } });
    await old();
    html = null;
    await monitor.run();
    expect(await told("site_down")).toBe(0);
    await monitor.run();
    await monitor.run();
    expect(await told("site_down")).toBe(1);
    expect((await b.get("/api/operations").expect(200)).body.attention).toEqual(expect.arrayContaining([expect.objectContaining({ key: "sites_down" })]));
    html = page("");
    await monitor.run();
    expect(await told("site_back")).toBe(1);
    html = page(`<meta name="viewport" content="x"><a href="tel:+20100">Call</a>${"coffee ".repeat(150)}`);
    await b.post(`/api/website/monitors/${watched.id}/check`).expect(200);
    html = "<html><meta name=\"robots\" content=\"noindex\">bare</html>";
    await b.post(`/api/website/monitors/${watched.id}/check`).expect(200);
    expect(await told("site_worse")).toBe(1);
    await (await h.signedIn("other@example.com")).b.post(`/api/website/monitors/${watched.id}/check`).expect(404);
  });

  it("shows the same links to everyone, and turns a complaint into a ticket", async () => {
    const { b } = await h.signedIn();
    const visitor = await h.browser();
    await b.put("/api/business-settings", { review_links: { google: "javascript:alert(1)" } }).expect(422);
    const { slug } = (await b.put("/api/business-settings", { review_enabled: true, review_links: { google: "https://g.page/r/x/review" } }).expect(200)).body;
    expect((await visitor.get(`/api/public/review/${slug}`).expect(200)).body.links).toEqual({ google: "https://g.page/r/x/review" });
    await visitor.post(`/api/public/review/${slug}`, { rating: 5, message: "Great", reply: true }).expect(422);
    await visitor.post(`/api/public/review/${slug}`, { rating: 5, message: "Great" }).expect(200);
    expect(await h.db.support_tickets.count()).toBe(0);
    await visitor.post(`/api/public/review/${slug}`, { rating: 1, message: "Cold coffee", name: "Hany" }).expect(200);
    expect(await h.db.support_tickets.findFirst()).toMatchObject({ channel: "review", priority: "high", contact_name: "Hany" });
    expect((await b.get("/api/records/reviews?source=direct").expect(200)).body.total).toBe(2);
    await b.put("/api/business-settings", { review_enabled: false }).expect(200);
    await visitor.get(`/api/public/review/${slug}`).expect(404);
  });

  it("compares complaints with the month before", async () => {
    const { b, org } = await h.signedIn();
    const at = (days: number, n: number) => Array.from({ length: n }, (_, i) => ({ organization_id: org.id, source: "google", external_id: `${days}-${i}`, content: "late", topic: "delivery", sentiment: "negative", posted_at: new Date(Date.now() - days * 86_400_000) }));
    await h.db.reputation_items.createMany({ data: [...at(5, 1), ...at(40, 3)] });
    expect((await b.get("/api/reputation/summary").expect(200)).body.topics).toMatchObject([{ name: "delivery", total: 4, negative_now: 1, negative_before: 3 }]);
  });

  it("turns the plan into tasks once, writes posts, and checks a competitor", async () => {
    const { b } = await h.signedIn();
    const items = [{ key: "map", title: "Add a map" }, { key: "map", title: "Again" }, { key: "phone", title: "Show a phone" }];
    const made = await Promise.all([1, 2].map(() => b.post("/api/google/tasks", { items })));
    expect(made.map((r) => r.body.created).sort()).toEqual([0, 2]);
    const task = (await b.get("/api/records/tasks?all=1").expect(200)).body.data.find((t: { title: string }) => ["Add a map", "Again"].includes(t.title));
    await b.patch(`/api/records/tasks/${task.id}`, { status: "done" }).expect(200);
    expect((await b.post("/api/google/tasks", { items }).expect(200)).body.created).toBe(1);
    fake(() => answer({ posts: ["One", 2, " ", "Three"] }));
    expect((await b.post("/api/google/posts", { language: "en" }).expect(200)).body.posts).toEqual(["One", "Three"]);
    jest.restoreAllMocks();
    jest.spyOn(global, "fetch").mockImplementation(async () => new Response(page("")));
    const rival = await add(b, "competitors", { name: "Delta", rating: 4.36 });
    expect(Number(rival.rating)).toBe(4.4);
    await b.post(`/api/google/competitors/${rival.id}/check`).expect(422);
    await b.patch(`/api/records/competitors/${rival.id}`, { website: "https://example.com" }).expect(200);
    expect((await b.post(`/api/google/competitors/${rival.id}/check`).expect(200)).body.site_score).toBeGreaterThan(0);
  });

  it("reminds of an appointment once", async () => {
    const { b } = await h.signedIn();
    await add(b, "appointments", { name: "Sara", starts_at: new Date(Date.now() + 3_600_000).toISOString(), ends_at: new Date(Date.now() + 5_400_000).toISOString() });
    for (let i = 0; i < 2; i++) await h.app.get(RemindersService).run();
    expect(await told("appointment_soon")).toBe(1);
  });
});
