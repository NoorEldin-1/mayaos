import { type About, reportError, reportRequest } from "../src/common/sentry";
import { type Harness, startApp } from "./harness";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NAMES = ["SENTRY_DSN", "SENTRY_SAMPLE_RATE", "SENTRY_TRACES_SAMPLE_RATE"];

describe("Telling Sentry", () => {
  const about: About = { correlation_id: "c-1", method: "GET", path: "/api/app/orders", user_id: "u-1", role: "ADMIN", organization: { id: "o-1", subscription_tier: "PRO" } };
  let h: Harness | undefined;
  let sent: { url: string; headers: Headers; parts: Row[] }[];
  let now = Date.parse("2031-01-01T00:00:00Z");
  beforeEach(() => {
    sent = [];
    // Each test in its own minute, because so many a minute are sent and no more.
    if (!h) jest.spyOn(Date, "now").mockReturnValue((now += 60_000));
    jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
      sent.push({ url: String(url), headers: new Headers(init?.headers), parts: Buffer.from(init?.body as Uint8Array).toString().split("\n").map((l) => JSON.parse(l) as Row) });
      return new Response("{}");
    });
    process.env.SENTRY_DSN = "https://abc123@o1.ingest.example.com/42";
  });
  afterEach(() => {
    jest.restoreAllMocks();
    for (const name of NAMES) delete process.env[name];
  });

  it("says nothing without a key, or with one that is not an address", () => {
    for (const dsn of ["", "nonsense", "https://o1.ingest.example.com/42"]) {
      process.env.SENTRY_DSN = dsn;
      reportError(new Error("x"), about);
    }
    expect(sent).toEqual([]);
  });

  it("names the workspace, the role and the request, and no person", () => {
    reportError(new TypeError("no such thing"), about);
    const [{ url, headers, parts: [head, item, event] }] = sent;
    expect(url).toBe("https://o1.ingest.example.com/api/42/envelope/");
    expect(headers.get("x-sentry-auth")).toContain("sentry_key=abc123");
    expect([head.event_id, item]).toEqual([event.event_id, { type: "event" }]);
    expect(event).toMatchObject({ tags: { tenant_id: "o-1", tenant_scope: "tenant", user_role: "ADMIN", correlation_id: "c-1", app_role: "api" }, user: { id: "u-1" }, contexts: { tenant: { plan: "PRO" } }, exception: { values: [{ type: "TypeError", value: "no such thing" }] } });
    const frames = event.exception.values[0].stacktrace.frames as Row[];
    expect(frames.at(-1)).toMatchObject({ filename: expect.stringContaining("sentry.spec.ts"), in_app: true });
  });

  it("marks what belongs to no workspace, and what the worker did", () => {
    reportError("only words", { job: "post-metrics" });
    expect(sent[0].parts[2]).toMatchObject({ transaction: "post-metrics", tags: { tenant_id: "none", tenant_scope: "none", app_role: "worker" }, exception: { values: [{ value: "only words" }] } });
  });

  it("measures a share of the requests, and none of those that are only noise", () => {
    process.env.SENTRY_TRACES_SAMPLE_RATE = "7";
    for (const path of ["/api/health", "/robots.txt", "/storage/media/a.jpg", "/app.css"]) reportRequest(now - 5, 200, { ...about, path });
    expect(sent).toEqual([]);
    reportRequest(now - 1500, 503, about);
    expect(sent[0].parts[2]).toMatchObject({ type: "transaction", transaction: "GET /api/app/orders", start_timestamp: (now - 1500) / 1000, contexts: { trace: { op: "http.server", status: "internal_error" } } });
    process.env.SENTRY_TRACES_SAMPLE_RATE = "0";
    reportRequest(now - 5, 200, about);
    expect(sent).toHaveLength(1);
    delete process.env.SENTRY_TRACES_SAMPLE_RATE;
    const luck = jest.spyOn(Math, "random").mockReturnValue(0.06);
    reportRequest(now - 5, 200, about);
    luck.mockReturnValue(0.04);
    reportRequest(now - 5, 200, about);
    expect(sent).toHaveLength(2);
  });

  it("stops at sixty a minute", () => {
    for (let i = 0; i < 80; i++) reportError(new Error("again"), about);
    expect(sent).toHaveLength(60);
  });

  describe("from the running API", () => {
    let app: Harness;
    beforeAll(async () => void (app = h = await startApp()));
    beforeEach(() => app.reset());
    afterAll(() => app.app.close());

    it("reports what broke, and not what was refused", async () => {
      process.env.SENTRY_TRACES_SAMPLE_RATE = "0";
      const { b, org } = await app.signedIn();
      await b.get("/api/media/nothing-here").expect(404);
      await b.post("/api/app/orders/run", { action: "nothing", input: {} });
      expect(sent).toEqual([]);
      jest.spyOn(app.db.media, "findMany").mockRejectedValue(new Error("the disk is gone"));
      const res = await b.get("/api/media").expect(500);
      expect(res.text).not.toContain("disk");
      expect(sent.map((s) => s.parts[2])).toMatchObject([{ tags: { tenant_id: org.id, correlation_id: res.headers["x-correlation-id"] }, exception: { values: [{ value: "the disk is gone" }] } }]);
    });
  });
});
