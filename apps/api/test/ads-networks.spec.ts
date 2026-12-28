import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { appUrl } from "../src/mail/mail.service";
import { uploadsDir } from "../src/media/media.service";
import { fake, Harness, startApp } from "./harness";

describe("TikTok, LinkedIn and Google ads managers", () => {
  let h: Harness;

  beforeAll(async () => {
    Object.assign(process.env, {
      TIKTOK_ADS_APP_ID: "ta", TIKTOK_ADS_SECRET: "tas", LINKEDIN_ADS_CLIENT_ID: "la", LINKEDIN_ADS_CLIENT_SECRET: "las",
      GOOGLE_ADS_CLIENT_ID: "ga", GOOGLE_ADS_CLIENT_SECRET: "gas", GOOGLE_ADS_DEVELOPER_TOKEN: "dev",
    });
    h = await startApp();
    await mkdir(join(uploadsDir(), "media"), { recursive: true });
    await writeFile(join(uploadsDir(), "media", "ad.jpg"), "bytes");
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  async function connected(identifier: string, extra = {}) {
    const signed = await h.signedIn();
    const card = await h.app.get(IntegrationsService).create(signed.org.id, identifier, {
      name: "Maya", provider_identifier: "77", access_token: "tok", refresh_token: "r1", token_expiration: new Date(Date.now() + 3_600_000),
      additional_settings: { ad_accounts: [], selected_ad_account_id: "100" }, ...extra,
    });
    return { ...signed, card };
  }

  describe("TikTok", () => {
    const ok = (data: object) => ({ code: 0, data });
    const accounts = ({ path }: { path: string }) => {
      if (path.endsWith("/oauth2/advertiser/get/")) return ok({ list: [{ advertiser_id: "100" }] });
      if (path.endsWith("/advertiser/info/")) return ok({ list: [{ advertiser_id: "100", name: "Shop", currency: "EGP", status: "STATUS_ENABLE", country: "EG" }] });
      return undefined;
    };
    const form = { name: "Sale", objective: "TRAFFIC", daily_budget: 25, countries: ["EG"], ad_text: "Buy", landing_page_url: "https://shop.example/", video_id: "v1" };

    it("connects with the code TikTok names auth_code", async () => {
      const { b } = await h.signedIn();
      fake((c) => (c.path.endsWith("/oauth2/access_token/") ? ok({ access_token: c.body.auth_code === "ac" ? "tok" : "" }) : accounts(c)));
      const start = await b.get("/integrations/connect/tiktok_ads").expect(302);
      await b.get(`/integrations/callback/tiktok_ads?auth_code=ac&state=${new URL(start.headers.location).searchParams.get("state")}`).expect(302);
      const { body } = await b.get("/api/tiktok-ads-manager/status").expect(200);
      expect(body).toMatchObject({ connected: true, selected_account: "100", ad_accounts: [{ name: "Shop", currency: "EGP", account_status: 1 }] });
    });

    it("creates everything paused with the first identity, then launches and deletes", async () => {
      const { b, org } = await connected("tiktok_ads");
      const calls = fake((c) => {
        if (c.path.endsWith("/tool/region/")) return ok({ region_info: [{ location_id: "357994", region_code: "EG" }, { location_id: "1", region_code: "US" }] });
        if (c.path.endsWith("/identity/get/")) return ok({ identity_list: [{ identity_id: "i1", identity_type: "TT_USER" }] });
        if (c.path.endsWith("/campaign/create/")) return ok({ campaign_id: "c1" });
        if (c.path.endsWith("/adgroup/create/")) return ok({ adgroup_id: "g1" });
        if (c.path.endsWith("/ad/create/")) return ok({ ad_ids: ["a1"] });
        return accounts(c) ?? ok({});
      });
      const sent = (end: string) => calls.find((c) => c.path.endsWith(end))!.body;
      const { body } = await b.post("/api/tiktok-ads-manager/campaigns", form).expect(201);
      expect(body).toMatchObject({ remote_id: "c1", daily_budget: 2500, status: "PAUSED", ad_sets: [{ remote_id: "g1", optimization_goal: "CLICK", billing_event: "CPC", ads: [{ remote_id: "a1" }] }] });
      expect(sent("/campaign/create/")).toMatchObject({ operation_status: "DISABLE", budget: 25, budget_mode: "BUDGET_MODE_DAY" });
      expect(sent("/adgroup/create/")).toMatchObject({ operation_status: "DISABLE", location_ids: ["357994"] });
      expect(sent("/ad/create/").creatives[0]).toMatchObject({ identity_id: "i1", identity_type: "TT_USER", ad_format: "SINGLE_VIDEO" });

      await b.post("/api/tiktok-ads-manager/campaigns/c1/status", { status: "ACTIVE" }).expect(200);
      expect(sent("/adgroup/status/update/")).toMatchObject({ adgroup_ids: ["g1"], operation_status: "ENABLE" });
      expect(sent("/campaign/status/update/")).toMatchObject({ campaign_ids: ["c1"], operation_status: "ENABLE" });

      await b.del("/api/tiktok-ads-manager/campaigns/c1").expect(200);
      expect(await h.db.ad_campaigns.count({ where: { organization_id: org.id } })).toBe(0);
      expect(await h.db.ads.count({ where: { organization_id: org.id } })).toBe(0);
    });

    it("checks the form, unknown countries and TikTok's own errors", async () => {
      const { b } = await connected("tiktok_ads");
      fake((c) => accounts(c) ?? (c.path.endsWith("/campaign/get/") ? { code: 40001, message: "No access" } : ok({})));
      const url = "/api/tiktok-ads-manager/campaigns";
      await b.post(url, { ...form, daily_budget: 5 }).expect(422);
      await b.post(url, { ...form, start_time: "2099-01-02", end_time: "2099-01-01" }).expect(422);
      expect((await b.post(url, form).expect(422)).body.message).toContain("None of the requested countries");
      expect((await b.get(url).expect(422)).body.message).toContain("No access");
    });
  });

  describe("LinkedIn", () => {
    it("creates a paused campaign for resolved countries and archives it", async () => {
      const { b } = await connected("linkedin_ads");
      const calls = fake(({ path, query, body }) => {
        if (path.endsWith("/rest/adAccounts")) return { elements: [{ id: 100, name: "Corp", currency: "EUR", status: "ACTIVE" }] };
        if (path.endsWith("/adTargetingEntities")) return { elements: query.get("query") === "Egypt" ? [{ urn: "urn:li:geo:106155005", name: "Egypt" }] : [] };
        if (path.endsWith("/adCampaignGroups")) return { headers: { "x-restli-id": "g1" } };
        if (path.endsWith("/adCampaigns") && body.name) return { headers: { "x-restli-id": "555" } };
        if (path.endsWith("/adAnalytics")) return { elements: [{ impressions: 200, clicks: 3, costInLocalCurrency: "4.5" }] };
        return {};
      });
      const url = "/api/linkedin-ads-manager/campaigns";
      const form = { name: "Hiring", objective: "JOB_APPLICANT", daily_budget: 15, countries: ["Egypt", "Nowhere"] };
      expect((await b.post(url, form).expect(201)).body).toMatchObject({ remote_id: "555", status: "PAUSED", daily_budget: 1500, ad_sets: [] });
      expect(calls.find((c) => c.path.endsWith("/adCampaigns"))!.body).toMatchObject({
        status: "PAUSED", costType: "CPC", dailyBudget: { amount: "15.00", currencyCode: "EUR" },
        targetingCriteria: { include: { and: [{ or: { "urn:li:adTargetingFacet:locations": ["urn:li:geo:106155005"] } }] } },
      });
      expect((await b.get(`${url}/555/insights`).expect(200)).body).toMatchObject({ impressions: 200, clicks: 3, ctr: 1.5 });
      await b.del(`${url}/555`).expect(200);
      expect(calls.at(-1)!.body).toEqual({ patch: { $set: { status: "ARCHIVED" } } });
      expect((await b.post(url, { ...form, countries: ["Nowhere"] }).expect(422)).body.message).toContain("at least one target location");
    });
  });

  describe("Google", () => {
    const base = { name: "Shop", daily_budget: 10, final_url: "https://shop.example/", headlines: ["One", "Two", "Three"], descriptions: ["First", "Second"] };
    /** Names every created item after its resource, and keeps the operations. */
    function google(type = "SEARCH") {
      const operations: Record<string, any>[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
      const calls = fake(({ path, body }) => {
        if (path.endsWith("/token")) return { access_token: "new", expires_in: 3600 };
        if (path.endsWith(":listAccessibleCustomers")) return { resourceNames: ["customers/100", "customers/200"] };
        if (path.endsWith("/customers/200/googleAds:search")) return { status: 403, error: { message: "Closed" } };
        if (path.endsWith("googleAds:search")) {
          if (body.query.includes("FROM customer")) return { results: [{ customer: { descriptiveName: "Main", currencyCode: "USD", status: "ENABLED" } }] };
          if (body.query.includes("metrics")) return { results: [{ metrics: { impressions: "50", costMicros: "2500000" } }] };
          return { results: [{ campaign: { id: "1", name: "Shop", status: "ENABLED", advertisingChannelType: type }, campaignBudget: { amountMicros: "10000000" } }] };
        }
        const resource = /\/(\w+):mutate$/.exec(path)?.[1];
        if (!resource) return undefined;
        for (const o of body.operations) operations.push({ resource, ...o });
        return { results: body.operations.map((_: object, i: number) => ({ resourceName: `customers/100/${resource}/${i + 1}` })) };
      });
      return { calls, of: (resource: string) => operations.filter((o) => o.resource === resource) };
    }

    it("lists accounts that answer, renews the token and reads campaigns", async () => {
      const { b } = await connected("google_ads", { token_expiration: new Date(0) });
      const { calls } = google();
      const { body } = await b.get("/api/google-ads-manager/status").expect(200);
      expect(body.ad_accounts.map((a: { id: string }) => a.id)).toEqual(["100"]);
      expect(calls.at(-1)!.auth).toBe("Bearer new");
      expect((await b.get("/api/google-ads-manager/campaigns").expect(200)).body.campaigns[0]).toMatchObject({ id: "1", status: "ACTIVE", daily_budget: 1000 });
      expect((await b.get("/api/google-ads-manager/campaigns/1/insights").expect(200)).body).toEqual({ impressions: 50, spend: 2.5 });
      await b.get("/api/google-ads-manager/campaigns/abc/insights").expect(422);
    });

    it("creates a search campaign and launches its ad group with it", async () => {
      const { b } = await connected("google_ads");
      const { of } = google();
      const url = "/api/google-ads-manager/campaigns";
      const form = { ...base, campaign_type: "SEARCH", keywords: [{ text: "shoes", match_type: "EXACT" }], cpc_bid: 0.5 };
      await b.post(url, { ...form, headlines: ["One"] }).expect(422);
      expect((await b.post(url, form).expect(201)).body).toMatchObject({ remote_id: "1", objective: "SEARCH", status: "PAUSED", daily_budget: 1000 });
      expect(of("campaigns")[0].create).toMatchObject({ status: "PAUSED", manualCpc: {} });
      expect(of("adGroups")[0].create).toMatchObject({ status: "PAUSED", cpcBidMicros: "500000" });
      expect(of("adGroupCriteria")[0].create.keyword).toEqual({ text: "shoes", matchType: "EXACT" });
      expect(of("adGroupAds")[0].create.ad.responsiveSearchAd.headlines).toHaveLength(3);
      await b.post(`${url}/1/status`, { status: "ACTIVE" }).expect(200);
      expect(of("adGroups")[1].update).toMatchObject({ resourceName: "customers/100/adGroups/1", status: "ENABLED" });
      expect(of("campaigns")[1].update.status).toBe("ENABLED");
      await b.del(`${url}/1`).expect(200);
      expect(of("campaigns")[2].remove).toBe("customers/100/campaigns/1");
    });

    it("builds a Performance Max asset group from uploaded images", async () => {
      const { b } = await connected("google_ads");
      const { of } = google("PERFORMANCE_MAX");
      const image = appUrl("/storage/media/ad.jpg");
      const form = { ...base, campaign_type: "PERFORMANCE_MAX", long_headline: "Long", business_name: "Shop", marketing_image_url: image, logo_image_url: image };
      await b.post("/api/google-ads-manager/campaigns", form).expect(201);
      expect(of("assetGroupAssets").map((o) => o.create.fieldType)).toEqual([
        "HEADLINE", "HEADLINE", "HEADLINE", "DESCRIPTION", "DESCRIPTION", "LONG_HEADLINE", "BUSINESS_NAME", "MARKETING_IMAGE", "LOGO",
      ]);
      await b.post("/api/google-ads-manager/campaigns/1/status", { status: "ACTIVE" }).expect(200);
      expect(of("assetGroups")[1].update.status).toBe("ENABLED");
    });
  });
});
