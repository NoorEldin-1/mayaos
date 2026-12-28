import { IntegrationsService } from "../src/integrations/integrations.service";
import { Harness, startApp } from "./harness";

type Handler = (url: URL, body: URLSearchParams) => object | undefined;

/** Stands in for Meta: answers by path and records every call. */
function fakeMeta(handler: Handler) {
  const calls: { path: string; body: URLSearchParams }[] = [];
  jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const body = (init?.body as URLSearchParams | undefined) ?? new URLSearchParams();
    calls.push({ path: url.pathname, body });
    const answer = handler(url, body);
    const error = (answer as { error?: object } | undefined)?.error;
    return new Response(JSON.stringify(answer ?? { data: [] }), { status: error ? 400 : 200 });
  });
  return calls;
}

describe("Meta connections", () => {
  let h: Harness;

  beforeAll(async () => {
    Object.assign(process.env, { FACEBOOK_APP_ID: "app", FACEBOOK_APP_SECRET: "secret", INSTAGRAM_CONFIG_ID: "cfg" });
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  type Browser = Awaited<ReturnType<Harness["signedIn"]>>["b"];
  async function connect(b: Browser, identifier: string) {
    const start = await b.get(`/integrations/connect/${identifier}`).expect(302);
    const state = new URL(start.headers.location).searchParams.get("state")!;
    await b.get(`/integrations/callback/${identifier}?code=abc&state=${state}`).expect(302).expect("Location", "/integrations");
    return (await b.get("/api/page-props")).body.flash as { success?: string; error?: string };
  }

  const page = (id: string, token = `token-${id}`) => ({ id, name: `Page ${id}`, access_token: token });
  const facebookLogin = (pages: object[]): Handler => (url) => {
    if (url.pathname.endsWith("/oauth/access_token")) return { access_token: "user-token", expires_in: 5_000_000 };
    if (url.pathname.endsWith("/debug_token")) return { data: { type: "USER" } };
    if (url.pathname.endsWith("/me/accounts")) return { data: pages };
    if (url.pathname.endsWith("/me")) return { id: "fb-user", name: "Someone" };
  };

  it("adds one card per Page and only new Pages the next time", async () => {
    const { b } = await h.signedIn();
    fakeMeta(facebookLogin([page("1"), page("2")]));
    expect((await connect(b, "facebook")).success).toBe("Facebook Page connected for 2 Pages: Page 1, Page 2.");
    fakeMeta(facebookLogin([page("1", "newer"), page("3")]));
    expect((await connect(b, "facebook")).success).toBe("Facebook Page connected for Page 3.");
    const cards = (await b.get("/api/integrations")).body;
    expect(cards.map((c: { name: string }) => c.name)).toEqual(["Page 1", "Page 2", "Page 3"]);
    expect(JSON.stringify(cards)).not.toMatch(/token-|newer|user-token/);
  });

  it("rejects a callback that this browser did not start", async () => {
    const { b } = await h.signedIn();
    const calls = fakeMeta(facebookLogin([page("1")]));
    await b.get("/integrations/callback/facebook?code=abc&state=forged").expect(302);
    expect((await b.get("/api/page-props")).body.flash.error).toContain("expired");
    expect(calls).toHaveLength(0);
  });

  async function facebookCard(organizationId: string) {
    return h.app.get(IntegrationsService).create(organizationId, "facebook", {
      name: "Page 1", provider_identifier: "fb-user", username: "1", access_token: "user-token",
      additional_settings: { pages: [page("1", "old")], selected_page_id: "1" },
    });
  }

  it("publishes several photos as one post", async () => {
    const { b, org } = await h.signedIn();
    const card = await facebookCard(org.id);
    let uploads = 0;
    const calls = fakeMeta((url) => (url.pathname.endsWith("/photos") ? { id: `photo-${++uploads}` } : { id: "1_99" }));
    const image = [{ url: "https://example.com/a.jpg" }, { url: "https://example.com/b.jpg" }];
    const res = await b.post("/api/posts", { content: "Hi", integration_id: card.id, state: "QUEUE", image }).expect(201);
    expect(res.body.release_url).toBe("https://facebook.com/1_99");
    const feed = calls.find((c) => c.path.endsWith("/1/feed"))!.body;
    expect([feed.get("message"), feed.get("attached_media[1]")]).toEqual(["Hi", '{"media_fbid":"photo-2"}']);
  });

  it("gets a new Page token when the old one was revoked", async () => {
    const { b, org } = await h.signedIn();
    const card = await facebookCard(org.id);
    fakeMeta((url, body) => {
      if (url.pathname.endsWith("/feed")) return body.get("access_token") === "fresh" ? { id: "1_5" } : { error: { code: 190, message: "expired" } };
      if (url.pathname.endsWith("/me/accounts")) return { data: [page("1", "fresh")] };
    });
    const res = await b.post("/api/posts", { content: "Hi", integration_id: card.id, state: "QUEUE" }).expect(201);
    expect(res.body).toMatchObject({ state: "PUBLISHED", release_id: "1_5" });
  });

  it("lets the user pick Instagram accounts, then publishes to one", async () => {
    const { b } = await h.signedIn();
    const account = (id: string) => ({ id: `page-${id}`, access_token: `pt-${id}`, instagram_business_account: { id, username: `user${id}` } });
    fakeMeta((url) => {
      if (url.pathname.endsWith("/oauth/access_token")) return { access_token: "system-token" };
      if (url.pathname.endsWith("/debug_token")) return { data: { type: "SYSTEM_USER" } };
      if (url.pathname.endsWith("/me/accounts")) return { data: [account("7"), account("8")] };
    });
    expect((await connect(b, "instagram")).success).toBe("Instagram: signed in. Choose which new accounts to add.");
    expect((await b.get("/api/integrations")).body).toEqual([]);
    expect((await b.get("/api/integrations/pending")).body.accounts).toHaveLength(2);
    await b.post("/api/integrations/pending", { ids: ["8"] }).expect(200, { message: "Instagram connected for user8." });
    await b.post("/api/integrations/pending", { ids: ["7"] }).expect(410);
    expect((await b.get("/api/integrations/pending")).body).toBeNull();
    const [card] = (await b.get("/api/integrations?organic=1")).body;

    const calls = fakeMeta((url) => {
      if (url.pathname.endsWith("/8/media")) return { id: "container" };
      if (url.pathname.endsWith("/container")) return { status_code: "FINISHED" };
      if (url.pathname.endsWith("/media_publish")) return { id: "media" };
      if (url.pathname.endsWith("/media")) return { permalink: "https://instagram.com/p/1" };
    });
    const post = { content: "Hi", integration_id: card.id, state: "QUEUE", image: [{ url: "https://example.com/a.jpg" }] };
    expect((await b.post("/api/posts", post).expect(201)).body.release_url).toBe("https://instagram.com/p/1");
    expect(calls[0].body.get("access_token")).toBe("pt-8");
  });

  it("deletes every stored token when a card is removed", async () => {
    const { b, org } = await h.signedIn();
    const card = await facebookCard(org.id);
    await (await h.signedIn("other@example.com")).b.del(`/api/integrations/${card.id}`).expect(404);
    await b.del(`/api/integrations/${card.id}`).expect(200);
    const row = await h.db.integrations.findFirstOrThrow({ where: { id: card.id, deleted_at: undefined } });
    expect([row.access_token, row.additional_settings]).toEqual([null, {}]);
    expect((await b.get("/api/integrations")).body).toEqual([]);
  });
});
