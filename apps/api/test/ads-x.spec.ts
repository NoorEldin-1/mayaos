import { IntegrationsService } from "../src/integrations/integrations.service";
import { fake, Harness, startApp } from "./harness";

const json = { "content-type": "application/json" };
const answer = (data: object, isError = false) => ({ result: { isError, content: [{ type: "text", text: JSON.stringify(data) }] } });

describe("X ads manager", () => {
  let h: Harness;

  beforeAll(async () => {
    Object.assign(process.env, { TWITTER_ADS_CLIENT_ID: "xa", TWITTER_ADS_CLIENT_SECRET: "xas" });
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    jest.restoreAllMocks();
  });
  afterAll(() => h.app.close());

  /** Answers X tool calls by name; `list_*` accounts and funding are always there. */
  function x(tools: Record<string, (args: Record<string, string>) => object | undefined> = {}) {
    const used: { tool: string; args: Record<string, unknown> }[] = [];
    fake(({ path, body, auth }) => {
      if (path.endsWith("/oauth2/token")) return { access_token: "new", refresh_token: "r2", expires_in: 7200 };
      if (path.endsWith("/users/me")) return { data: { id: "77", name: "Maya", username: "maya" } };
      if (!path.endsWith("/mcp")) return undefined;
      const { name, arguments: args } = body.params;
      used.push({ tool: name, args });
      if (auth === "Bearer stale") return { status: 401 };
      const custom = tools[name]?.(args);
      if (custom) return custom;
      if (name === "list_ads_accounts") return answer({ data: [{ id: "a1", name: "One", approval_status: "ACCEPTED" }, { id: "a2", name: "Two" }, { id: "a3", deleted: true }] });
      if (name === "list_funding_instruments") return answer({ data: [{ id: "f1", currency: "USD", type: "CREDIT_CARD" }] });
      return answer({ data: [] });
    });
    return used;
  }

  async function connected(token = "tok") {
    const signed = await h.signedIn();
    const card = await h.app.get(IntegrationsService).create(signed.org.id, "twitter_ads", {
      name: "Maya", provider_identifier: "77", access_token: token, refresh_token: "r1",
      additional_settings: { ad_accounts: [], selected_ad_account_id: "a2" },
    });
    return { ...signed, card };
  }
  const form = { name: "Sale", objective: "REACH", funding_instrument_id: "f1", daily_budget: 12.5, countries: ["US", "US"], tweet_url: "https://x.com/maya/status/1234567" };

  it("connects, lists accounts and keeps the chosen one after connecting again", async () => {
    const { b } = await h.signedIn();
    x();
    const connect = async () => {
      const start = await b.get("/integrations/connect/twitter_ads").expect(302);
      const url = new URL(start.headers.location);
      expect(url.searchParams.get("scope")).toContain("ads.write");
      await b.get(`/integrations/callback/twitter_ads?code=c&state=${url.searchParams.get("state")}`).expect(302);
    };
    expect((await b.get("/api/twitter-ads-manager/status")).body).toEqual({ connected: false });
    await connect();
    const status = (await b.get("/api/twitter-ads-manager/status").expect(200)).body;
    expect(status).toMatchObject({ connected: true, selected_account: "a1", ads_api_error: null });
    expect(status.ad_accounts).toHaveLength(2);
    expect(status.ad_accounts[0]).toMatchObject({ id: "a1", currency: "USD", account_status: 1, disabled: false });
    await b.post("/api/twitter-ads-manager/select-account", { ad_account_id: "a2" }).expect(200);
    await b.post("/api/twitter-ads-manager/select-account", { ad_account_id: "zz" }).expect(422);
    await connect();
    expect((await b.get("/api/twitter-ads-manager/status")).body.selected_account).toBe("a2");
    await b.post("/api/twitter-ads-manager/disconnect").expect(200);
    expect((await b.get("/api/twitter-ads-manager/status")).body).toEqual({ connected: false });
  });

  it("shows why X refused, without losing the connection", async () => {
    const { b } = await connected();
    x({ list_ads_accounts: () => answer({ reason: "client-not-enrolled" }, true) });
    const { body } = await b.get("/api/twitter-ads-manager/status").expect(200);
    expect(body.connected).toBe(true);
    expect(body.ads_api_error).toContain("Ads Starter");
  });

  it("creates a paused campaign, then launches its line item with it", async () => {
    const { b, org } = await connected();
    const used = x({
      create_campaign: () => answer({ data: { id: "c1" } }),
      create_line_item: () => answer({ data: { id: "l1" } }),
      promote_post: () => answer({ data: [{ id: "p1" }] }),
    });
    const { body } = await b.post("/api/twitter-ads-manager/campaigns", { ...form, end_date: "2099-01-01" }).expect(201);
    expect(body).toMatchObject({ remote_id: "c1", status: "PAUSED", daily_budget: 1250, ad_account_id: "a2" });
    expect(body.ad_sets[0]).toMatchObject({ remote_id: "l1", status: "PAUSED", ads: [{ remote_id: "p1", creative: { tweet_id: "1234567" } }] });
    expect(used.find((c) => c.tool === "create_line_item")!.args).toMatchObject({ daily_budget_amount_local_micro: 12_500_000, end_time: "2099-01-02T00:00:00Z" });
    expect(used.filter((c) => c.tool === "add_targeting_criterion")).toHaveLength(1);
    expect(used.some((c) => c.tool.startsWith("activate"))).toBe(false);

    await b.post("/api/twitter-ads-manager/campaigns/c1/status", { status: "ACTIVE" }).expect(200);
    expect(used.slice(-2).map((c) => c.tool)).toEqual(["activate_line_item", "activate_campaign"]);
    expect(await h.db.ad_sets.findFirst({ where: { organization_id: org.id } })).toMatchObject({ status: "ACTIVE" });

    const removed = await b.del("/api/twitter-ads-manager/campaigns/c1").expect(200);
    expect(removed.body.status).toBe("PAUSED");
    expect(used.at(-1)).toMatchObject({ tool: "update_campaign", args: { entity_status: "PAUSED" } });
  });

  it("keeps what was created when a later step fails", async () => {
    const { b } = await connected();
    x({ create_campaign: () => answer({ data: { id: "c1" } }), create_line_item: () => answer({ errors: [{ message: "Too low", parameter: "budget" }] }, true) });
    const { body } = await b.post("/api/twitter-ads-manager/campaigns", form).expect(422);
    expect(body.message).toBe("X Ads: Too low (budget)");
    expect(body.campaign).toMatchObject({ remote_id: "c1", error: "X Ads: Too low (budget)" });
  });

  it("rejects bad forms before calling X", async () => {
    const { b } = await connected();
    const used = x();
    const url = "/api/twitter-ads-manager/campaigns";
    await b.post(url, { ...form, tweet_url: "https://example.com/1" }).expect(422);
    await b.post(url, { ...form, total_budget: 5 }).expect(422);
    await b.post(url, { ...form, end_date: "2020-01-01" }).expect(422);
    expect(used.some((c) => c.tool === "create_campaign")).toBe(false);
    await b.get(`${url}/${encodeURIComponent("1 OR 1")}/insights`).expect(404);
  });

  it("lists campaigns with line item budgets and renews a rejected token once", async () => {
    const { b, card } = await connected("stale");
    x({
      list_campaigns: () => answer({ data: [{ id: "c1", name: "Old", entity_status: "ACTIVE", created_at: "2026-11-01T00:00:00Z", reasons_not_servable: ["NO_FUNDS"] }, { id: "c2", name: "New", created_at: "2026-12-01T00:00:00Z" }] }),
      list_line_items: () => answer({ data: [{ campaign_id: "c1", objective: "REACH", daily_budget_amount_local_micro: 5_000_000 }] }),
    });
    const { body } = await b.get("/api/twitter-ads-manager/campaigns").expect(200);
    expect(body.campaigns.map((c: { id: string }) => c.id)).toEqual(["c2", "c1"]);
    expect(body.campaigns[1]).toMatchObject({ status: "ACTIVE", effective_status: "No funds", objective: "REACH", daily_budget: 500, created_time: "2026-11-01 00:00:00" });
    expect((await h.app.get(IntegrationsService).find(card.id))!.access_token).toBe("new");
  });

  it("adds up a month of results", async () => {
    const { b } = await connected();
    const used = x({ get_account_stats: () => answer({ data: [{ id_data: [{ metrics: { impressions: [100], clicks: [2], billed_charge_local_micro: [1_000_000], likes: null } }] }] }) });
    const { body } = await b.get("/api/twitter-ads-manager/campaigns/c1/insights").expect(200);
    expect(used).toHaveLength(5);
    expect(body).toMatchObject({ impressions: 500, clicks: 10, spend: 5, ctr: 2, cpc: 0.5, cpm: 10, likes: 0 });
  });

  it("drafts with AI only when a key is set, and reports a refusal", async () => {
    const { b } = await connected();
    const url = "/api/twitter-ads-manager/ai-draft";
    const prompt = "Promote our summer sale in Egypt";
    x();
    expect((await b.post(url, { prompt }).expect(422)).body.message).toContain("ANTHROPIC_API_KEY");
    process.env.ANTHROPIC_API_KEY = "test";
    const draft = { name: "Summer", objective: "REACH", daily_budget: 10, total_budget: 0, countries: ["Egypt"], rationale: "Why" };
    const message = { id: "m", type: "message", role: "assistant", content: [{ type: "text", text: JSON.stringify(draft) }], usage: {} };
    let stop_reason = "end_turn";
    const calls = fake(({ path }) => (path.endsWith("/v1/messages") ? { ...message, stop_reason, headers: json } : answer({ data: [] })));
    expect((await b.post(url, { prompt }).expect(200)).body).toEqual(draft);
    expect(calls.at(-1)!.body).toMatchObject({ model: "claude-haiku-5-5", output_config: { format: { type: "json_schema" } } });
    stop_reason = "refusal";
    expect((await b.post(url, { prompt }).expect(422)).body.message).toContain("declined");
  });

  it("drafts with OpenAI when Anthropic has no key or refuses it", async () => {
    const { b } = await connected();
    const url = "/api/twitter-ads-manager/ai-draft";
    const prompt = "Promote our summer sale in Egypt";
    const draft = { name: "Summer", objective: "REACH", daily_budget: 10, total_budget: 0, countries: ["Egypt"], rationale: "Why" };
    let content = JSON.stringify(draft);
    const calls = fake(({ path }) => {
      if (path.endsWith("/v1/messages")) return { status: 401, type: "error", error: { type: "authentication_error", message: "invalid x-api-key" }, headers: json };
      if (path.endsWith("/chat/completions")) return { choices: [{ message: { content } }] };
      return answer({ data: [] });
    });
    process.env.OPENAI_API_KEY = "test";
    expect((await b.post(url, { prompt }).expect(200)).body).toEqual(draft);
    expect(calls.some((c) => c.path.endsWith("/v1/messages"))).toBe(false);
    expect(calls.at(-1)!.body.response_format.json_schema).toMatchObject({ strict: true, schema: { type: "object", additionalProperties: false } });

    process.env.ANTHROPIC_API_KEY = "expired";
    expect((await b.post(url, { prompt }).expect(200)).body).toEqual(draft);
    expect(calls.some((c) => c.path.endsWith("/v1/messages"))).toBe(true);

    content = JSON.stringify({ ...draft, objective: "NOPE" });
    expect((await b.post(url, { prompt }).expect(422)).body.message).toContain("unreadable");
  });

  it("keeps other workspaces out", async () => {
    await connected();
    const other = await h.signedIn("other@example.com");
    x();
    expect((await other.b.get("/api/twitter-ads-manager/status")).body).toEqual({ connected: false });
    await other.b.post("/api/twitter-ads-manager/campaigns/c1/status", { status: "ACTIVE" }).expect(422);
  });
});
