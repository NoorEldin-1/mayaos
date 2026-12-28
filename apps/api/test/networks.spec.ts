import { Db } from "../src/common/db";
import { UpkeepService } from "../src/insights/upkeep.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { pacificMidnight } from "../src/integrations/meta/instagram.insights";
import { Harness, startApp } from "./harness";

interface Call {
  path: string;
  query: URLSearchParams;
  auth: string | null;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
}
type Handler = (call: Call) => object | undefined;

/** Stands in for the networks: `status` in an answer sets the HTTP status. */
function fake(handler: Handler): Call[] {
  const calls: Call[] = [];
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const raw = init?.body;
    const body = typeof raw === "string" ? JSON.parse(raw) : raw instanceof URLSearchParams || raw instanceof FormData ? Object.fromEntries(raw as unknown as Iterable<[string, string]>) : {};
    const call = { path: url.host + url.pathname, query: url.searchParams, auth: new Headers(init?.headers).get("authorization"), body };
    calls.push(call);
    const { status = 200, ...answer } = (handler(call) ?? { data: {} }) as { status?: number };
    return new Response(JSON.stringify(answer), { status });
  });
  return calls;
}

describe("TikTok, X and Threads", () => {
  let h: Harness;
  let store: IntegrationsService;

  beforeAll(async () => {
    Object.assign(process.env, {
      TIKTOK_CLIENT_KEY: "tk", TIKTOK_CLIENT_SECRET: "ts", TIKTOK_PAGE_INSIGHTS_CLIENT_KEY: "tpk", TIKTOK_PAGE_INSIGHTS_CLIENT_SECRET: "tps",
      TWITTER_CLIENT_ID: "x", TWITTER_CLIENT_SECRET: "xs", THREADS_APP_ID: "th", THREADS_APP_SECRET: "ths",
    });
    h = await startApp();
    store = h.app.get(IntegrationsService);
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  async function connect(b: Browser, identifier: string, callback = identifier) {
    const start = await b.get(`/integrations/connect/${identifier}`).expect(302);
    const url = new URL(start.headers.location);
    await b.get(`/integrations/callback/${callback}?code=abc&state=${url.searchParams.get("state")}`).expect(302);
    return { url, flash: (await b.get("/api/page-props")).body.flash as { success?: string; error?: string } };
  }
  const image = [{ url: "https://example.com/a.jpg" }];

  it("connects TikTok through the neutral callback and publishes photos", async () => {
    const { b } = await h.signedIn();
    fake(({ path }) => {
      if (path.endsWith("/oauth/token/")) return { access_token: "tok", refresh_token: "ref", expires_in: 86400 };
      if (path.endsWith("/user/info/")) return { data: { user: { open_id: "o1", display_name: "Maya" } }, error: { code: "ok" } };
    });
    const { url, flash } = await connect(b, "tiktok", "oauth");
    expect(url.searchParams.get("redirect_uri")).toMatch(/\/integrations\/callback\/oauth$/);
    expect(flash.success).toBe("TikTok connected for Maya.");
    const [card] = (await b.get("/api/integrations")).body;

    const calls = fake(({ path }) => {
      if (path.endsWith("/content/init/")) return { data: { publish_id: "p1" }, error: { code: "ok" } };
      if (path.endsWith("/status/fetch/")) return { data: { status: "PUBLISH_COMPLETE" }, error: { code: "ok" } };
    });
    const post = { content: "Hi", integration_id: card.id, state: "QUEUE", image, settings: { tiktok: { privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: true } } };
    expect((await b.post("/api/posts", post).expect(201)).body).toMatchObject({ state: "PUBLISHED", release_id: "p1" });
    expect(calls[0].body.post_info).toMatchObject({ privacy_level: "PUBLIC_TO_EVERYONE", disable_comment: true, auto_add_music: false });
    expect(calls[0].body.post_info).not.toHaveProperty("disable_duet");
    expect(calls[0].auth).toBe("Bearer tok");
  });

  it("explains why TikTok refuses to post now", async () => {
    const { b, org } = await h.signedIn();
    const card = await store.create(org.id, "tiktok", { name: "Maya", provider_identifier: "o1", access_token: "tok" });
    fake(() => ({ status: 403, error: { code: "spam_risk_too_many_posts" } }));
    const res = await b.get(`/api/integrations/${card.id}/tiktok/creator-info`).expect(422);
    expect(res.body.message).toContain("daily posting limit");
    const other = await h.signedIn("other@example.com");
    await other.b.get(`/api/integrations/${card.id}/tiktok/creator-info`).expect(404);
  });

  it("connects X with PKCE and shares the new grant with other live cards only", async () => {
    const { b, org } = await h.signedIn();
    const second = await h.account("second@example.com");
    const account = { name: "Maya", provider_identifier: "42", access_token: "old", refresh_token: "old" };
    const live = await store.create(second.org.id, "twitter", account);
    const removed = await store.create(second.org.id, "twitter", { ...account, access_token: null, refresh_token: null });
    await h.db.integrations.update({ where: { id: removed.id }, data: { deleted_at: new Date() } });
    const calls = fake(({ path }) => {
      if (path.endsWith("/oauth2/token")) return { access_token: "new", refresh_token: "new-ref", expires_in: 7200 };
      if (path.endsWith("/users/me")) return { data: { id: "42", name: "Maya", username: "maya" } };
    });
    const { url, flash } = await connect(b, "twitter");
    expect(flash.success).toBe("Twitter / X connected for maya.");
    const verifier = calls[0].body.code_verifier as string;
    const { createHash } = await import("crypto");
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(url.searchParams.get("code_challenge"));
    expect((await store.find(live.id))!.access_token).toBe("new");
    expect((await h.db.integrations.findFirstOrThrow({ where: { id: removed.id, deleted_at: undefined } })).access_token).toBeNull();
    expect(await h.db.integrations.count({ where: { organization_id: org.id } })).toBe(1);
  });

  it("posts to X, and says so when the credit is used up", async () => {
    const { b, org } = await h.signedIn();
    const card = await store.create(org.id, "twitter", { name: "Maya", provider_identifier: "42", access_token: "tok" });
    const post = { content: "Hi", integration_id: card.id, state: "QUEUE" };
    fake(() => ({ data: { id: "99" } }));
    expect((await b.post("/api/posts", post).expect(201)).body.release_url).toBe("https://x.com/i/web/status/99");
    fake(() => ({ status: 402, title: "CreditsDepleted" }));
    const failed = await b.post("/api/posts", post);
    expect(JSON.stringify(failed.body)).toContain("console.x.com");
  });

  it("renews an X token once even when two workers ask together", async () => {
    const { org } = await h.signedIn();
    const card = await store.create(org.id, "twitter", { name: "Maya", provider_identifier: "42", access_token: "old", refresh_token: "r1", token_expiration: new Date(0) });
    const calls = fake(() => ({ access_token: "new", refresh_token: "r2", expires_in: 7200 }));
    const { Registry } = await import("../src/integrations/registry");
    const x = h.app.get(Registry).get("twitter");
    const both = await Promise.all([x.refreshToken(card), x.refreshToken(card)]);
    expect(both.map((c) => c.access_token)).toEqual(["new", "new"]);
    expect(calls).toHaveLength(1);
  });

  it("publishes a Threads carousel", async () => {
    const { b, org } = await h.signedIn();
    const card = await store.create(org.id, "threads", { name: "Maya", username: "maya", provider_identifier: "7", access_token: "tok" });
    let made = 0;
    const calls: { body: Record<string, string> }[] = [];
    // Not fake(): `status` is also a Threads field.
    jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push({ body: Object.fromEntries((init?.body as URLSearchParams) ?? []) });
      const answer = path.endsWith("/7/threads") ? { id: `c${++made}` } : path.endsWith("/threads_publish") ? { id: "t1" } : path.endsWith("/t1") ? { permalink: "https://threads.net/p/1" } : { status: "FINISHED" };
      return new Response(JSON.stringify(answer));
    });
    const res = await b.post("/api/posts", { content: "Hi", integration_id: card.id, state: "QUEUE", image: [...image, { url: "https://example.com/b.mp4" }] }).expect(201);
    expect(res.body.release_url).toBe("https://threads.net/p/1");
    expect(calls.find((c) => c.body.media_type === "CAROUSEL")!.body.children).toBe("c1,c2");
  });

  it("shows live account numbers, keeps them, and backs off when throttled", async () => {
    const { b, org } = await h.signedIn();
    const row = await store.create(org.id, "tiktok_page_insights", { name: "Maya", provider_identifier: "o1", access_token: "tok" });
    const yesterday = new Date(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
    await h.app.get(Db).page_metrics.create({ data: { integration_id: row.id, organization_id: org.id, account_key: "tiktok:o1", date: yesterday, followers: 90, counters: { followers: 90, following: 1, likes: 5, videos: 1 } } });
    fake(() => ({ data: { user: { follower_count: 100, following_count: 2, likes_count: 10, video_count: 2 } } }));
    expect((await b.get("/api/page-insights/accounts")).body.accounts).toMatchObject([{ platform: "tiktok", supported: true, needs_reconnect: null }]);
    const first = (await b.get(`/api/page-insights/${row.id}?days=7`).expect(200)).body;
    expect(first.kpis[0]).toMatchObject({ key: "followers", value: 100, change: 10 });
    expect(first).toMatchObject({ stale: false, unavailable: null, totals: { followers: 100 } });

    const calls = fake(() => ({ status: 429 }));
    const second = (await b.get(`/api/page-insights/${row.id}?days=7&force=1`)).body;
    expect(second).toMatchObject({ stale: true, unavailable: { reason: "throttled" }, totals: { followers: 100 } });
    expect(second.extra.length).toBeGreaterThan(0);
    await b.get(`/api/page-insights/${row.id}?days=7&force=1`);
    expect(calls).toHaveLength(1);
    await (await h.signedIn("other@example.com")).b.get(`/api/page-insights/${row.id}`).expect(404);
  });

  it("reads Facebook and Instagram insights", async () => {
    const { b, org } = await h.signedIn();
    const fb = await store.create(org.id, "facebook_page_insights", {
      name: "Page", provider_identifier: "u", access_token: "ut", additional_settings: { pages: [{ id: "1", access_token: "pt" }], selected_page_id: "1" },
    });
    const ig = await store.create(org.id, "instagram_page_insights", { name: "IG", provider_identifier: "8", access_token: "it", additional_settings: { login: "facebook" } });
    const today = new Date().toISOString().slice(0, 10);
    fake(({ path, query }) => {
      if (/\/(1|8)$/.test(path)) return { name: "Page", followers_count: 50 };
      if (query.get("period") === "day" && query.get("metric_type") !== "total_value") {
        return { data: query.get("metric")!.split(",").map((name) => ({ name, values: [{ value: 3, end_time: `${today}T07:00:00+0000` }] })) };
      }
      if (query.get("metric_type") === "total_value" && !query.get("breakdown")) return { data: [{ name: "reach", total_value: { value: 9 } }, { name: "saves", total_value: { value: -1 } }] };
      return { data: [] };
    });
    const page = (await b.get(`/api/page-insights/${fb.id}`)).body;
    expect(page.totals).toMatchObject({ followers: 50, impressions: 3, engagement: 3 });
    expect(page.daily).toHaveLength(1);
    const insta = (await b.get(`/api/page-insights/${ig.id}`)).body;
    expect(insta.totals).toMatchObject({ followers: 50, reach: 9 });
    expect(insta.extra.find((c: { key: string }) => c.key === "saves").value).toBe(0);
  });

  it("stores post metrics every night and marks Meta cards that lost access", async () => {
    const { b, org } = await h.signedIn();
    const threads = await store.create(org.id, "threads", { name: "Maya", provider_identifier: "7", access_token: "tok" });
    const post = await h.db.posts.create({ data: { id: "post1", organization_id: org.id, integration_id: threads.id, content: "Hi", state: "PUBLISHED", published_at: new Date(), release_id: "t1" } });
    fake(({ query }) => ({ data: [{ name: query.get("metric"), values: [{ value: 4 }] }] }));
    await h.app.get(UpkeepService).postMetrics();
    expect(await h.db.post_metrics.findUnique({ where: { post_id: post.id } })).toMatchObject({ impressions: 4, likes: 4, shares: 4 });

    process.env.FACEBOOK_APP_ID = "app";
    process.env.FACEBOOK_APP_SECRET = "secret";
    await store.create(org.id, "facebook", { name: "Page", provider_identifier: "u", access_token: "ut", additional_settings: { selected_page_id: "1" } });
    const { MetaGrantCheck } = await import("../src/integrations/meta/grant-check");
    const scopes = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
    const lost = async () => (await b.get("/api/integrations")).body.find((c: { identifier: string }) => c.identifier === "facebook").needs_reconnect;
    fake(() => ({ data: { is_valid: true, scopes, granular_scopes: [{ scope: "pages_show_list", target_ids: ["2"] }] } }));
    await h.app.get(MetaGrantCheck).runAll();
    expect(await lost()).toEqual(["page"]);
    fake(() => ({ status: 500 }));
    await h.app.get(MetaGrantCheck).runAll();
    expect(await lost()).toEqual(["page"]);
    fake(() => ({ data: { is_valid: true, scopes } }));
    await h.app.get(MetaGrantCheck).runAll();
    expect(await lost()).toBeNull();
  });

  it("starts Instagram's day at midnight in California", () => {
    expect(pacificMidnight(0, new Date("2026-01-10T12:00:00Z")).toISOString()).toBe("2026-01-10T08:00:00.000Z");
    expect(pacificMidnight(1, new Date("2026-07-10T03:00:00Z")).toISOString()).toBe("2026-07-10T07:00:00.000Z");
  });
});
