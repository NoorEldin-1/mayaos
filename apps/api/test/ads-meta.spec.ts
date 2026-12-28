import { IntegrationsService } from "../src/integrations/integrations.service";
import { fake, Harness, startApp } from "./harness";

const form = {
  name: "Sale", objective: "OUTCOME_TRAFFIC", daily_budget: 12.5, locations: [{ key: "EG", type: "country", name: "Egypt" }, { key: "777", type: "city", name: "Cairo" }],
  age_min: 20, publisher_platforms: ["facebook"], creative_type: "link", page_id: "5", link: "https://shop.example/", headline: "Hi", start_time: "2099-01-01T10:00",
};

describe("Meta ads", () => {
  let h: Harness;

  beforeAll(async () => {
    Object.assign(process.env, { META_ADS_APP_ID: "ma", META_ADS_APP_SECRET: "mas" });
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const card = (org: string, identifier: string, access_token: string, extra = {}) =>
    h.app.get(IntegrationsService).create(org, identifier, { name: identifier, provider_identifier: "9", access_token, ...extra });

  /** Creations answer an id made of the kind; `pixels` is an ads login, `social` a Facebook one with a second account. */
  function meta(prediction: object = { status: 1 }) {
    const calls = fake(({ path, query, body }) => {
      const token = query.get("access_token") ?? body.access_token;
      if (path.endsWith("/oauth/access_token")) return { access_token: "pixels", expires_in: 5000 };
      if (path.endsWith("/me")) return { id: "9", name: "Maya" };
      if (path.endsWith("/me/adaccounts")) {
        const one = { id: "act_1", account_id: "1", name: "One", currency: "EGP", account_status: 1 };
        return { data: token === "social" ? [one, { id: "act_2", account_id: "2", name: "Two", currency: "USD", account_status: 1 }] : [one] };
      }
      if (path.endsWith("/me/accounts")) return { data: [{ id: "5", name: "Page" }] };
      if (path.endsWith("/instagram_accounts")) return { data: [{ id: "31", username: "maya" }] };
      if (path.endsWith("/insights")) return { data: [{ impressions: "10", spend: "1.5" }] };
      if (path.endsWith("/campaigns") && !body.name) return { data: [{ id: "c-remote", name: "Theirs", status: "PAUSED", daily_budget: "500" }] };
      if (path.endsWith("/p1")) return prediction;
      if (path.endsWith("/reachfrequencypredictions")) return { id: body.action === "reserve" ? "p2" : "p1" };
      const kind = /act_\d\/(campaigns|adsets|adcreatives|ads)$/.exec(path)?.[1];
      return kind ? { id: `${kind}-1` } : { success: true };
    });
    const sent = (end: string) => calls.filter((c) => c.path.endsWith(end) && Object.keys(c.body).length).map((c) => c.body);
    return { calls, sent };
  }

  it("connects and keeps the login token out of the answers", async () => {
    const { b } = await h.signedIn();
    meta();
    expect((await b.get("/api/ads/status").expect(200)).body).toEqual({ connected: false });
    const start = await b.get("/integrations/connect/meta_ads").expect(302);
    const url = new URL(start.headers.location);
    expect(url.searchParams.get("scope")).toBe("ads_management,ads_read,business_management");
    await b.get(`/integrations/callback/meta_ads?code=c&state=${url.searchParams.get("state")}`).expect(302);
    const { body, text } = await b.get("/api/ads/status").expect(200);
    expect(body).toMatchObject({ connected: true, has_ads_connection: true, selected_account: "act_1", ad_accounts: [{ id: "act_1", currency: "EGP" }] });
    expect(text).not.toContain("pixels");
  });

  it("merges the accounts of all logins and gives a shared one to the ads login", async () => {
    const { b, org } = await h.signedIn();
    meta();
    await card(org.id, "facebook", "social");
    const ads = await card(org.id, "meta_ads", "pixels");
    const { body } = await b.get("/api/ads/status").expect(200);
    expect(body.ad_accounts.map((a: Record<string, string>) => [a.id, a.connection_type])).toEqual([["act_1", "meta_ads"], ["act_2", "facebook"]]);
    await b.post("/api/ads/select-account", { ad_account_id: "act_9" }).expect(422);
    await b.post("/api/ads/select-account", { ad_account_id: "act_2" }).expect(200);
    expect((await b.get("/api/ads/status")).body.selected_account).toBe("act_2");
    expect((await b.get("/api/ads-manager/pages").expect(200)).body).toEqual([{ id: "5", name: "Page" }]);
    await h.db.integrations.update({ where: { id: ads.id }, data: { disabled: true } });
    expect((await b.post("/api/ads/campaigns", { ...form, ad_account_id: "act_1" })).status).toBe(201);
  });

  it("creates an auction campaign paused, launches all its parts and deletes it", async () => {
    const { b, org } = await h.signedIn();
    const { sent } = meta();
    await card(org.id, "meta_ads", "pixels", { additional_settings: { selected_ad_account_id: "act_1" } });
    await b.post("/api/ads/campaigns", { ...form, link: null }).expect(422);
    expect((await b.get("/api/ads/last-form").expect(200)).body).toBeNull();
    const { body } = await b.post("/api/ads/campaigns", form).expect(201);
    expect(body).toMatchObject({
      remote_id: "campaigns-1", status: "PAUSED", daily_budget: 1250,
      ad_sets: [{ remote_id: "adsets-1", optimization_goal: "LINK_CLICKS", ads: [{ remote_id: "ads-1", remote_creative_id: "adcreatives-1" }] }],
    });
    expect(sent("/campaigns")[0]).toMatchObject({ status: "PAUSED", daily_budget: "1250", buying_type: "AUCTION" });
    expect(JSON.parse(sent("/adsets")[0].targeting)).toMatchObject({ geo_locations: { countries: ["EG"], cities: [{ key: "777" }] }, age_min: 20, publisher_platforms: ["facebook"] });
    expect(JSON.parse(sent("/adcreatives")[0].object_story_spec)).toEqual({ page_id: "5", link_data: { link: "https://shop.example/", name: "Hi" }, instagram_user_id: "31" });
    expect((await b.get("/api/ads/last-form")).body).toMatchObject({ name: "Sale", start_time: "2099-01-01T10:00" });

    // The all-campaigns screen starts the paused ad set and ad as well.
    await b.post("/api/ads-manager/campaigns/campaigns-1/status", { status: "ACTIVE" }).expect(200);
    for (const id of ["/ads-1", "/adsets-1", "/campaigns-1"]) expect(sent(id)).toEqual([{ status: "ACTIVE", access_token: "pixels" }]);
    expect((await b.get(`/api/ads/campaigns/${body.id}`)).body).toMatchObject({ status: "ACTIVE", ad_sets: [{ status: "ACTIVE", ads: [{ status: "ACTIVE" }] }] });
    expect((await b.post(`/api/ads/campaigns/${body.id}/pause`).expect(200)).body.status).toBe("PAUSED");
    expect((await b.get(`/api/ads/campaigns/${body.id}/insights`)).body).toEqual({ impressions: "10", spend: "1.5" });

    const other = await h.signedIn("other@example.com");
    await other.b.del(`/api/ads/campaigns/${body.id}`).expect(404);
    await b.del(`/api/ads/campaigns/${body.id}`).expect(200);
    expect(sent("/campaigns-1").at(-1)).toMatchObject({ status: "DELETED" });
    expect((await b.get("/api/ads/campaigns")).body).toEqual([]);
  });

  it("reserves reach first, and creates nothing on Meta when it is refused", async () => {
    const { b, org } = await h.signedIn();
    await card(org.id, "meta_ads", "pixels", { additional_settings: { selected_ad_account_id: "act_1" } });
    const reserved = { ...form, buying_type: "RESERVED", objective: "OUTCOME_AWARENESS", end_time: "2099-01-09T10:00", frequency_cap: 2 };
    const refused = meta({ status: 3, external_minimum_budget: 500000, external_minimum_reach: 200000 });
    await b.post("/api/ads/campaigns", { ...reserved, frequency_cap: null }).expect(422);
    const { body } = await b.post("/api/ads/campaigns", reserved).expect(422);
    expect(body.message).toContain("minimum budget of about $5,000");
    expect(refused.sent("/campaigns")).toEqual([]);
    await b.post(`/api/ads/campaigns/${body.campaign.id}/launch`).expect(422);

    jest.restoreAllMocks();
    const { sent } = meta();
    const created = await b.post("/api/ads/campaigns", reserved).expect(201);
    expect(created.body).toMatchObject({ status: "ACTIVE", daily_budget: null, ad_sets: [{ rf_prediction_id: "p2", frequency_cap: 2, status: "ACTIVE" }] });
    expect(sent("/reachfrequencypredictions")[0]).toMatchObject({ budget: "1250", destination_ids: '["5"]' });
    expect(sent("/adsets")[0]).toMatchObject({ rf_prediction_id: "p2" });
  });

  it("falls back to the next login when the first cannot read an account", async () => {
    const { b, org } = await h.signedIn();
    await card(org.id, "meta_ads", "pixels", { additional_settings: { selected_ad_account_id: "act_2" } });
    fake(({ query }) => (query.get("access_token") === "pixels" ? { status: 400, error: { code: 100, message: "No access" } } : { data: [{ id: "c1", name: "Theirs", status: "ACTIVE" }] }));
    expect((await b.get("/api/ads-manager/campaigns").expect(422)).body.message).toBe("Meta Ads API error (100): No access");
    await card(org.id, "facebook", "social");
    expect((await b.get("/api/ads-manager/campaigns").expect(200)).body).toMatchObject({ ad_account_id: "act_2", campaigns: [{ id: "c1" }] });
  });
});
