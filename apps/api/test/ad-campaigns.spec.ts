import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { AdCare } from "../src/ads/campaigns/care.service";
import { AdCampaigns } from "../src/ads/campaigns/campaigns.service";
import { ctaOf, homeOf, majorOf, metaCta, minorOf, narrowingOf, patternsOf, provenLine, scheduleOf, type Scored, scoreOf, targetingOf, usual } from "../src/ads/campaigns/rules";
import { AiQuotaError } from "../src/ai/failures";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { ContentWriter } from "../src/marketing/content/writer.service";
import type { Browser, Row } from "./catalog-kit";
import { books } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const env = { ...process.env };
const DAY = 86_400_000;
const at = (s: string) => new Date(s);
const result = (r: Partial<Record<"impressions" | "reach" | "clicks" | "spend" | "ctr" | "conversions", number>>) => ({ impressions: 0, reach: 0, clicks: 0, spend: 0, ctr: 0, conversions: 0, ...r });

describe("the rules of ads", () => {
  it("counts money in the smallest unit of its currency", () => {
    expect([minorOf(12.5, "EGP"), minorOf(12.5), minorOf(500, "JPY"), minorOf(0.29, "USD")]).toEqual([1250, 1250, 500, 29]);
    expect([majorOf(1250n, "EGP"), majorOf(500, "jpy"), majorOf(null)]).toEqual([12.5, 500, 0]);
    expect([homeOf("EGP"), homeOf("usd"), homeOf("XXX"), homeOf(null)]).toEqual(["EG", "US", null, null]);
  });

  it("keeps only what narrows the audience, and never lets Meta widen it", () => {
    expect(narrowingOf({ age_min: 18, age_max: 65, genders: "all", countries: [] })).toBeNull();
    expect(narrowingOf({ age_min: 25, age_max: 44, genders: "women", countries: ["EG"] })).toEqual({ age_min: 25, age_max: 44, genders: "women", countries: ["EG"] });
    expect(targetingOf(["EG"], null)).toEqual({ geo_locations: { countries: ["EG"] }, targeting_automation: { advantage_audience: 0 } });
    expect(targetingOf(["EG"], { age_min: 25, genders: "women" })).toMatchObject({ age_min: 25, genders: [2] });
    expect(targetingOf(["EG"], { genders: "men" })).toMatchObject({ genders: [1] });
  });

  it("reads the first and last day on the clock of the account", () => {
    const now = at("2027-01-10T12:00:00Z");
    expect(scheduleOf(at("2027-01-12"), at("2027-01-14"), "Africa/Cairo", now)).toEqual({ start_time: at("2027-01-11T22:00:00Z"), end_time: at("2027-01-14T21:59:59Z") });
    // A first day that has passed is now, and a last day that is too near is left out.
    expect(scheduleOf(at("2027-01-01"), at("2027-01-10"), "UTC", now)).toEqual({});
    expect(scheduleOf(null, at("2027-01-12"), "Not/AZone", now)).toEqual({ end_time: at("2027-01-12T23:59:59Z") });
  });

  it("knows the buttons", () => {
    expect([ctaOf("shop now"), ctaOf("BOOK_NOW"), ctaOf("rob"), ctaOf(null)]).toEqual(["SHOP_NOW", "BOOK_NOW", "LEARN_MORE", "LEARN_MORE"]);
    expect([metaCta("BOOK_NOW"), metaCta("DONATE"), metaCta(null)]).toEqual(["BOOK_TRAVEL", "DONATE_NOW", "LEARN_MORE"]);
  });

  it("scores an ad against the others: 0.6 for what it brought and 0.4 for the clicks", () => {
    const good = result({ impressions: 1000, clicks: 40, spend: 10, conversions: 4 });
    const poor = result({ impressions: 1000, clicks: 10, spend: 10, conversions: 1 });
    const avg = usual([good, poor]);
    expect(avg).toEqual({ ctr: 0.025, value: 0.25 });
    expect(scoreOf(good, avg)).toEqual({ score: 1.6, classification: "leading" });
    expect(scoreOf(poor, avg)).toEqual({ score: 0.4, classification: "low" });
    expect(scoreOf(result({ impressions: 1000, clicks: 40, spend: 10, conversions: 1 }), avg)).toEqual({ score: 0.88, classification: "bubble" });
    expect(scoreOf(result({ impressions: 1000, clicks: 10, spend: 10, conversions: 4 }), avg)).toEqual({ score: 1.12, classification: "promising" });
    // Nothing is ever bought: the clicks alone decide.
    expect([1.3, 1, 0.5].map((x) => scoreOf(result({ impressions: 1000, clicks: 10 * x }), { ctr: 0.01, value: 0 }).classification)).toEqual(["leading", "promising", "low"]);
    expect(scoreOf(result({}), { ctr: 0, value: 0 })).toEqual({ score: null, classification: null });
  });

  it("learns only from enough ads, and only what most winners share", () => {
    const ad = (classification: string | null, over: Partial<Scored> = {}): Scored => ({ headline: "Short one", primary_text: "x".repeat(70), cta: "SHOP_NOW", angle: "urgency", score: 1, classification, ...over });
    expect(patternsOf([ad("leading"), ad("low")], "SALES", "facebook")).toBeNull();
    expect(patternsOf([ad("low"), ad("low"), ad("bubble")], "SALES", "facebook")).toBeNull();
    const found = patternsOf([ad("leading", { score: 2, headline: "Best" }), ad("promising"), ad("low", { angle: "pain_point" })], "SALES", "facebook");
    expect(found).toEqual({ objective: "SALES", platform: "facebook", winning_ads: 2, scored_ads: 3, angle: "urgency", cta: "SHOP_NOW", headline_length: "very short (under 30 characters)", primary_text_length: "medium (60-120 characters)", best_headline: "Best" });
    expect(patternsOf([ad("leading"), ad("leading", { angle: "pain_point" }), ad("low")], null, null)).not.toHaveProperty("angle");
    expect(provenLine(found)).toContain('used the "urgency" angle');
    expect(provenLine(null)).toBe("");
  });
});

describe("ad campaigns", () => {
  let h: Harness;
  let folder: string;
  let drawn: string;
  const { runner, off, told } = books(() => h);
  const { act, done, refused } = runner("marketing");

  beforeAll(async () => {
    h = await startApp();
    folder = mkdtempSync(join(tmpdir(), "maya-"));
    drawn = (await sharp({ create: { width: 60, height: 60, channels: 3, background: "#ffffff" } }).png().toBuffer()).toString("base64");
  });
  beforeEach(async () => {
    process.env = { ...env, OPENAI_API_KEY: "test", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", AI_IMAGE_FALLBACKS: "", UPLOADS_DIR: folder };
    await h.reset();
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = { ...env }; });
  afterAll(async () => { await h.app.close(); rmSync(folder, { recursive: true, force: true }); });

  type Refuse = (part: string, body: Row) => string | null | undefined;
  /** Meta and the AI. A creation answers the next id of its kind; `refuse` gives the words Meta says no with. */
  function network({ refuse = () => null, facts = {}, results = {}, lists = {}, pages = [{ id: "5", name: "Page" }], answer = null }: { refuse?: Refuse; facts?: object; results?: Record<string, object>; lists?: { campaigns?: object[]; ads?: object[] }; pages?: object[]; answer?: unknown } = {}) {
    const counts: Record<string, number> = {};
    const calls = fake(({ path, body }) => {
      if (path.includes("openai")) {
        if (path.includes("images")) return { data: [{ b64_json: drawn }] };
        return answer === null ? { status: 500, error: { message: "down" } } : { model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 40, completion_tokens: 20 } };
      }
      const writes = Object.keys(body).length > 0;
      const kind = /act_\d\/(campaigns|adsets|adcreatives|ads)$/.exec(path)?.[1];
      if (writes) {
        const no = refuse(kind ?? path.split("/").pop()!, body);
        if (no) return { status: 400, error: { code: 100, message: no } };
        if (kind) return { id: `${kind}-${(counts[kind] = (counts[kind] ?? 0) + 1)}` };
        return { success: true };
      }
      if (path.endsWith("/me/adaccounts")) return { data: [{ id: "act_1", account_id: "1", name: "One", currency: "EGP", account_status: 1 }, { id: "act_2", account_id: "2", name: "Two", currency: "USD", account_status: 2 }] };
      if (path.endsWith("/me/accounts")) return { data: pages };
      if (path.endsWith("/insights")) { const row = results[path.split("/").at(-2)!]; return { data: row ? [row] : [] }; }
      if (kind === "campaigns") return { data: lists.campaigns ?? [] };
      if (kind === "ads") return { data: lists.ads ?? [] };
      return { business_country_code: "EG", currency: "EGP", timezone_name: "Africa/Cairo", account_status: 1, ...facts };
    });
    const sent = (end: string) => calls.filter((c) => c.path.endsWith(`/${end}`) && Object.keys(c.body).length).map((c) => c.body as Row);
    /** Everything that was switched on, in the order it happened. */
    const switched = (status: string) => calls.filter((c) => c.body.status === status && !/act_\d\//.test(c.path)).map((c) => c.path.split("/").pop());
    return { calls, sent, switched };
  }

  const connect = (org: string) => h.app.get(IntegrationsService).create(org, "meta_ads", { name: "Ads", provider_identifier: "9", access_token: "pixels", additional_settings: { selected_ad_account_id: "act_1" } } as never);
  const ready = async () => { const who = await h.signedIn(); await connect(who.org.id); return who; };
  const slot = (n: number, over: object = {}) => ({ headline: `Headline ${n}`, primary_text: `Words ${n}`, description: `Line ${n}`, cta: "SHOP_NOW", angle: "urgency", image_url: `https://img.example/${n}.png`, ...over });
  const three = [slot(1), slot(2), slot(3)];
  const form = { name: "Summer sale", objective: "SALES", platform: "facebook", budget_daily: 50, target_countries: ["EG"], landing_url: "https://shop.example/sale", conversion_type: "website", ads: three };
  const make = async (b: Browser, over: object = {}): Promise<string> => (await done(b, "build_campaign", { ...form, ...over })).campaigns[0].campaign_id;
  const row = (id: string) => h.db.ad_campaigns.findFirstOrThrow({ where: { id, deleted_at: undefined }, include: { ad_sets: { include: { ads: { orderBy: { position: "asc" } } } } } });
  const list = async (b: Browser): Promise<Row[]> => (await b.get("/api/marketing/ads").expect(200)).body.campaigns;

  describe("making one", () => {
    it("keeps everything that was planned, and spends and asks nothing", async () => {
      const { b } = await ready();
      const { calls } = network();
      const made = await done(b, "build_campaign", {
        ...form, priority: "high", tags: "summer, sale, summer", audience: "Women 25-44", start_date: "2099-03-01", duration_days: 7, target_age_min: 25, target_age_max: 44, target_genders: "women", description: "The big one", budget_shift_threshold: 5, optimization_check_days: 90,
      });
      expect(made).toMatchObject({ status: "ok", ai_failure: false, campaigns: [{ name: "Summer sale", auto_optimize: false, optimization_check_days: 30, budget_shift_threshold: 1 }] });
      expect(calls.filter((c) => c.path.includes("openai") || Object.keys(c.body).length)).toHaveLength(0);
      const c = await row(made.campaigns[0].campaign_id);
      expect(c).toMatchObject({ goal: "SALES", objective: "OUTCOME_TRAFFIC", priority: "high", tags: ["summer", "sale"], audience: "Women 25-44", narrowing: { age_min: 25, age_max: 44, genders: "women", countries: ["EG"] }, currency: "EGP", ad_account_id: "act_1", remote_id: null });
      expect([c.starts_on, c.ends_on].map((d) => d!.toISOString().slice(0, 10))).toEqual(["2099-03-01", "2099-03-07"]);
      expect(c.ad_sets[0]).toMatchObject({ daily_budget: 5000n });
      expect(c.ad_sets[0].ads.map((a) => a.headline)).toEqual(["Headline 1", "Headline 2", "Headline 3"]);
      expect((await list(b))[0]).toMatchObject({ status: "draft", budget_daily: 50, currency: "EGP", on_meta: false });
    });

    it("takes exactly three whole ads", async () => {
      const { b } = await ready();
      network();
      for (const ads of [[slot(1)], [...three, slot(4)], [slot(1), slot(2), slot(3, { image_url: "javascript:alert(1)" })], [slot(1), slot(2), slot(3, { primary_text: " " })]]) await refused(b, "build_campaign", { ...form, ads }, "ADS_MUST_BE_THREE");
      await refused(b, "build_campaign", { ads: three }, "MISSING_PRODUCT");
      expect(await h.db.ad_campaigns.count()).toBe(0);
    });

    it("cuts words that are too long and leaves out countries that do not exist", async () => {
      const { b } = await ready();
      network();
      const c = await row(await make(b, { target_countries: "eg, zz, SA", ads: [slot(1, { headline: "h".repeat(90), primary_text: "t".repeat(400), description: "d".repeat(90), cta: "rob", angle: "x" }), slot(2), slot(3)] }));
      expect(c.narrowing).toEqual({ countries: ["EG", "SA"] });
      const [ad] = c.ad_sets[0].ads;
      expect([ad.headline!.length, ad.primary_text!.length, ad.description!.length, ad.cta, ad.angle]).toEqual([40, 125, 30, "LEARN_MORE", "feature_highlight"]);
    });

    it("gives the same campaign for the same key, also at the same moment", async () => {
      const { b } = await ready();
      network();
      const first = await make(b, { idempotency_key: "k1" });
      const again = await done(b, "build_campaign", { ...form, idempotency_key: "k1" });
      expect([again.duplicate, again.campaigns[0].campaign_id]).toEqual([true, first]);
      await Promise.all([1, 2, 3].map(() => act(b, "build_campaign", { ...form, idempotency_key: "k2" })));
      expect(await h.db.ad_campaigns.count()).toBe(2);
      const { b: other, org } = await h.signedIn("other@example.com");
      await connect(org.id);
      expect(await make(other, { idempotency_key: "k1" })).not.toBe(first);
    });

    it("lets the AI write three ads with pictures in the voice of the brand, and keeps nothing until the campaign is made", async () => {
      const { b, org } = await ready();
      await h.db.workspace_prompts.create({ data: { organization_id: org.id, version: 1, brand_voice_block: "Warm.", system_marketing: "You are the brand marketer.", forbidden_topics: ["politics"] } });
      const { calls } = network({ answer: { name: "Named by AI", ads: [{ headline: "One", primary_text: "First", description: "d", cta: "SIGN_UP", angle: "pain_point", image_prompt: "A cup" }, { headline: "Politics now", primary_text: "All about politics" }, { headline: "Three", primary_text: "Third", cta: "HACK", angle: "zzz" }] } });
      const { ads, ai_failure } = await done(b, "generate_campaign_ads", { name: "Beans", objective: "SALES", description: "Fresh beans\nRoasted today", target_countries: ["EG"] });
      expect(ai_failure).toBe(false);
      expect(ads).toHaveLength(3);
      expect(ads[0]).toMatchObject({ headline: "One", cta: "SIGN_UP", angle: "pain_point", image_url: expect.stringContaining("http") });
      expect(ads[1]).toMatchObject({ headline: "Three", cta: "LEARN_MORE", angle: "feature_highlight", image_url: null });
      // The forbidden one is gone, and its place is filled from the brief.
      expect(ads[2]).toMatchObject({ headline: "Beans", image_url: null });
      const [system, user] = calls.find((c) => c.path.includes("chat"))!.body.messages.map((m: Row) => m.content) as [string, string];
      expect(system).toContain("You are the brand marketer.");
      expect(system).toContain("NEVER mention or reference these forbidden topics: politics");
      expect(user).toContain("Target countries: EG");
      expect(await h.db.ad_campaigns.count()).toBe(0);
      expect((await done(b, "generate_campaign_ads", { name: "Beans", count: 1 })).ads).toHaveLength(1);
    });

    it("still gives three ads when the AI is down, and says so", async () => {
      const { b } = await ready();
      network();
      const made = await done(b, "build_campaign", { name: "Beans", description: "Fresh beans\nRoasted today" });
      expect(made).toMatchObject({ ai_failure: true, campaigns: [{ name: "Beans" }] });
      expect(made.campaigns[0].ads.map((a: Row) => [a.primary_text, a.angle])).toEqual([["Fresh beans", "pain_point"], ["Roasted today", "social_proof"], ["Fresh beans", "feature_highlight"]]);
    });

    it("saves nothing when the limit of the AI is reached", async () => {
      const { b } = await ready();
      network();
      jest.spyOn(h.app.get(ContentWriter), "ask").mockRejectedValue(new AiQuotaError("tenant_budget", "No more"));
      expect((await act(b, "build_campaign", { name: "Beans" })).status).toBe(429);
      expect(await h.db.ad_campaigns.count()).toBe(0);
    });

    it("offers the best posts to boost, and boosts none", async () => {
      const { b, org } = await ready();
      const { calls } = network();
      const post = await h.db.posts.create({ data: { id: "star1", organization_id: org.id, topic: "Star", state: "PUBLISHED", release_id: "5_1", platform: "facebook", metric: { create: { classification: "leading", score: 2 } } } });
      const made = await done(b, "build_campaign", { ...form, boost_leading_posts: true });
      expect(made.campaigns[0].boosted_posts).toEqual([{ post_id: post.id, topic: "Star", platform: "facebook", post_score: 2 }]);
      expect(calls.filter((c) => Object.keys(c.body).length)).toHaveLength(0);
    });
  });

  describe("launching", () => {
    it("builds all of it paused, then starts the ads, the ad set, and the campaign last", async () => {
      const { b } = await ready();
      const { sent, switched } = network();
      const id = await make(b, { target_age_min: 25, target_genders: "women", start_date: "2099-03-01", end_date: "2099-03-10" });
      expect(await done(b, "publish_campaign", { campaign_id: id })).toMatchObject({ launched: true, external_campaign_id: "campaigns-1", ads: ["ads-1", "ads-2", "ads-3"], countries: ["EG"] });
      expect(sent("act_1/campaigns")).toEqual([expect.objectContaining({ objective: "OUTCOME_TRAFFIC", status: "PAUSED", buying_type: "AUCTION", special_ad_categories: "[]" })]);
      const [set] = sent("act_1/adsets");
      expect(set).toMatchObject({ campaign_id: "campaigns-1", status: "PAUSED", daily_budget: "5000", optimization_goal: "LINK_CLICKS", start_time: "2099-02-28T22:00:00.000Z", end_time: "2099-03-10T21:59:59.000Z" });
      expect(JSON.parse(set.targeting)).toEqual({ geo_locations: { countries: ["EG"] }, targeting_automation: { advantage_audience: 0 }, age_min: 25, genders: [2] });
      expect(JSON.parse(sent("act_1/adcreatives")[0].object_story_spec)).toEqual({ page_id: "5", link_data: { link: "https://shop.example/sale", message: "Words 1", name: "Headline 1", description: "Line 1", picture: "https://img.example/1.png", call_to_action: { type: "SHOP_NOW", value: { link: "https://shop.example/sale" } } } });
      expect(sent("act_1/ads").every((a) => a.status === "PAUSED")).toBe(true);
      expect(switched("ACTIVE")).toEqual(["ads-1", "ads-2", "ads-3", "adsets-1", "campaigns-1"]);
      expect((await list(b))[0]).toMatchObject({ status: "active", on_meta: true });
      expect(await told("campaign_published")).toBeGreaterThan(0);
      // Launching again builds nothing twice and does not tell everybody again.
      const before = await told("campaign_published");
      await done(b, "publish_campaign", { campaign_id: id });
      expect(sent("act_1/campaigns")).toHaveLength(1);
      expect(await told("campaign_published")).toBe(before);
    });

    it("can stop before starting anything", async () => {
      const { b } = await ready();
      const { switched } = network();
      const id = await make(b);
      expect(await done(b, "publish_campaign", { campaign_id: id, activate: false })).toMatchObject({ launched: false, drafted: true, ads: ["ads-1", "ads-2", "ads-3"] });
      expect(switched("ACTIVE")).toEqual([]);
      expect((await list(b))[0]).toMatchObject({ status: "draft", on_meta: true });
    });

    it("spends nothing when it fails half way, and goes on from there the next time", async () => {
      const { b } = await ready();
      const first = network({ refuse: (part) => (part === "adsets" ? "No such audience" : null) });
      const id = await make(b);
      expect(await refused(b, "publish_campaign", { campaign_id: id }, "ADSET_CREATE_FAILED")).toMatchObject({ message: "No such audience", partial: true, failed_at: "adset" });
      expect(first.switched("ACTIVE")).toEqual([]);
      expect((await list(b)).find((c) => c.id === id)).toMatchObject({ status: "draft", error: "No such audience" });
      jest.restoreAllMocks();
      const second = network();
      expect(await done(b, "publish_campaign", { campaign_id: id })).toMatchObject({ launched: true, external_campaign_id: "campaigns-1" });
      expect(second.sent("act_1/campaigns")).toHaveLength(0);
      expect((await list(b)).find((c) => c.id === id)).toMatchObject({ status: "active", error: null });
    });

    it("never starts the campaign when a part under it is refused", async () => {
      const { b } = await ready();
      const { switched } = network({ refuse: (part, body) => (part === "adsets-1" && body.status === "ACTIVE" ? "Payment needed" : null) });
      const id = await make(b);
      expect(await done(b, "publish_campaign", { campaign_id: id })).toMatchObject({ launched: false, message: "Payment needed" });
      expect(switched("ACTIVE")).not.toContain("campaigns-1");
      expect((await list(b))[0]).toMatchObject({ status: "draft", error: "Payment needed" });
      expect(await told("campaign_published")).toBe(0);
    });

    it("says what is wrong with the account when Meta only says no", async () => {
      const { b } = await ready();
      network({ facts: { account_status: 3 }, refuse: (part, body) => (part === "ads-1" && body.status === "ACTIVE" ? "Permissions error" : null) });
      expect((await done(b, "publish_campaign", { campaign_id: await make(b) })).message).toContain("unsettled balance");
    });

    it("runs with the ads that were accepted, and keeps why the other was not", async () => {
      const { b } = await ready();
      network({ refuse: (part, body) => (part === "adcreatives" && String(body.name).startsWith("Headline 2") ? "Bad picture" : null) });
      const id = await make(b);
      expect((await done(b, "publish_campaign", { campaign_id: id })).ads).toHaveLength(2);
      expect((await row(id)).ad_sets[0].ads.map((a) => a.error)).toEqual([null, "Bad picture", null]);
    });

    it("refuses when no ad was accepted", async () => {
      const { b } = await ready();
      const { switched } = network({ refuse: (part) => (part === "adcreatives" ? "Bad picture" : null) });
      await refused(b, "publish_campaign", { campaign_id: await make(b) }, "NO_ADS_CREATED");
      expect(switched("ACTIVE")).toEqual([]);
    });

    it("makes a new campaign after somebody deleted the first one on Meta", async () => {
      const { b } = await ready();
      network({ refuse: (part) => (part === "adsets" ? "Object with ID campaigns-1 does not exist" : null) });
      const id = await make(b);
      await refused(b, "publish_campaign", { campaign_id: id }, "ADSET_CREATE_FAILED");
      expect((await row(id)).remote_id).toBeNull();
      jest.restoreAllMocks();
      const { sent } = network();
      expect((await done(b, "publish_campaign", { campaign_id: id })).launched).toBe(true);
      expect(sent("act_1/campaigns")).toHaveLength(1);
    });

    it("needs an account, a Page and a budget, and does not send ads of another network to Meta", async () => {
      const { b } = await h.signedIn("none@example.com");
      network();
      await refused(b, "publish_campaign", { campaign_id: await make(b) }, "MISSING_EXTERNAL_CREDS");
      await refused(b, "publish_campaign", { campaign_id: "nope" }, "CAMPAIGN_NOT_FOUND");
      const { b: owner } = await ready();
      await refused(owner, "publish_campaign", { campaign_id: await make(owner, { budget_daily: 0 }) }, "INVALID_BUDGET");
      await refused(owner, "publish_campaign", { campaign_id: await make(owner, { platform: "linkedin" }) }, "UNSUPPORTED_PLATFORM");
      const id = await make(owner);
      jest.restoreAllMocks();
      const { sent } = network({ pages: [] });
      await refused(owner, "publish_campaign", { campaign_id: id }, "MISSING_FB_PAGE");
      expect(sent("act_1/campaigns")).toHaveLength(0);
    });

    it("sends the click to the Page when that was chosen, and never leaves an ad without a picture", async () => {
      const { b } = await ready();
      const { sent } = network();
      const id = await make(b, { conversion_type: "page" });
      const [ad] = (await row(id)).ad_sets[0].ads;
      await h.db.ads.update({ where: { id: ad.id }, data: { image_url: null } });
      await done(b, "publish_campaign", { campaign_id: id, activate: false });
      const { link_data } = JSON.parse(sent("act_1/adcreatives")[0].object_story_spec);
      expect(link_data).toMatchObject({ link: "https://www.facebook.com/5", picture: expect.stringContaining("/images/ad-placeholder.jpg") });
    });

    it("shows ads in the country of the account when none was chosen", async () => {
      const { b } = await ready();
      network({ facts: { business_country_code: "SA" } });
      expect((await done(b, "publish_campaign", { campaign_id: await make(b, { target_countries: [] }), activate: false })).countries).toEqual(["SA"]);
      expect((await done(b, "publish_campaign", { campaign_id: await make(b, { target_countries: [] }), activate: false, countries: ["AE"] })).countries).toEqual(["AE"]);
    });
  });

  describe("changing one that runs", () => {
    const live = async (b: Browser, over: object = {}) => { const id = await make(b, over); await done(b, "publish_campaign", { campaign_id: id }); return id; };

    it("pauses and starts again without waking an ad that was paused by hand", async () => {
      const { b } = await ready();
      const { switched } = network();
      const id = await live(b);
      const [first] = (await row(id)).ad_sets[0].ads;
      expect(await done(b, "pause_ad", { ad_id: first.id })).toMatchObject({ ad_status: "paused" });
      expect(await done(b, "pause_campaign", { campaign_id: id })).toMatchObject({ campaign_status: "paused" });
      expect(switched("PAUSED")).toEqual(["ads-1", "campaigns-1"]);
      expect((await list(b))[0].status).toBe("paused");
      await done(b, "publish_campaign", { campaign_id: id });
      expect(switched("ACTIVE").filter((x) => x === "ads-1")).toHaveLength(1);
      await done(b, "activate_ad", { ad_id: first.id });
      expect((await list(b))[0].ad_sets[0].ads.map((a: Row) => a.status)).toEqual(["active", "active", "active"]);
    });

    it("says nothing else than Meta did", async () => {
      const { b } = await ready();
      network({ refuse: (_p, body) => (body.status === "PAUSED" && !body.name ? "Not now" : null) });
      const id = await live(b);
      expect(await refused(b, "pause_campaign", { campaign_id: id }, "META_STATUS_FAILED")).toMatchObject({ message: "Not now" });
      expect((await list(b))[0].status).toBe("active");
    });

    it("cannot switch on an ad that is not on Meta", async () => {
      const { b } = await ready();
      network();
      const [ad] = (await row(await make(b))).ad_sets[0].ads;
      await refused(b, "activate_ad", { ad_id: ad.id }, "NOT_PUBLISHED");
    });

    it("gives a changed ad a new creative, and keeps the change only when Meta takes it", async () => {
      const { b } = await ready();
      const { sent } = network();
      const id = await live(b);
      const [ad] = (await row(id)).ad_sets[0].ads;
      expect(await done(b, "update_ad", { ad_id: ad.id, headline: "Better", cta: "BOOK_NOW", link_url: "https://shop.example/new" })).toMatchObject({ synced_to_meta: true, creative_id: "adcreatives-4" });
      const { link_data } = JSON.parse(sent("act_1/adcreatives").at(-1)!.object_story_spec);
      expect(link_data).toMatchObject({ name: "Better", link: "https://shop.example/new", message: "Words 1", call_to_action: { type: "BOOK_TRAVEL" } });
      expect(JSON.parse(sent("ads-1").at(-1)!.creative)).toEqual({ creative_id: "adcreatives-4" });
      jest.restoreAllMocks();
      network({ refuse: (part) => (part === "adcreatives" ? "Too loud" : null) });
      await refused(b, "update_ad", { ad_id: ad.id, headline: "LOUD" }, "CREATIVE_CREATE_FAILED");
      expect((await h.db.ads.findUniqueOrThrow({ where: { id: ad.id } })).headline).toBe("Better");
      await refused(b, "update_ad", { ad_id: ad.id }, "NOTHING_TO_UPDATE");
      await refused(b, "update_ad", { ad_id: ad.id, headline: "" }, "MISSING_HEADLINE");
    });

    it("changes a draft only here", async () => {
      const { b } = await ready();
      const { calls } = network();
      const id = await make(b);
      const [ad] = (await row(id)).ad_sets[0].ads;
      expect(await done(b, "update_ad", { ad_id: ad.id, caption: "New words" })).toMatchObject({ synced_to_meta: false });
      expect(await done(b, "update_ad_set", { campaign_id: id, budget_daily: 75.5 })).toMatchObject({ synced_to_meta: false });
      expect((await list(b))[0]).toMatchObject({ budget_daily: 75.5, ad_sets: [{ ads: [{ primary_text: "New words" }, {}, {}] }] });
      expect(calls.filter((c) => Object.keys(c.body).length)).toHaveLength(0);
    });

    it("changes the budget and the days, and takes the last day away", async () => {
      const { b } = await ready();
      const { sent } = network();
      const id = await live(b, { end_date: "2099-01-01" });
      await done(b, "update_ad_set", { campaign_id: id, budget_daily: 80 });
      expect(sent("adsets-1").at(-1)).toMatchObject({ daily_budget: "8000" });
      await done(b, "update_ad_set", { campaign_id: id, end_date: "2099-02-01" });
      expect(sent("adsets-1").at(-1)).toMatchObject({ end_time: "2099-02-01T21:59:59.000Z" });
      await done(b, "update_ad_set", { campaign_id: id, end_date: null });
      expect(sent("adsets-1").at(-1)).toMatchObject({ end_time: "0" });
      expect((await list(b))[0]).toMatchObject({ budget_daily: 80, ends_on: null });
      await refused(b, "update_ad_set", { campaign_id: id, budget_daily: 0 }, "INVALID_BUDGET");
      await refused(b, "update_ad_set", { campaign_id: id, start_date: "2099-02-01", end_date: "2099-01-01" }, "INVALID_DATES");
      await refused(b, "update_ad_set", { campaign_id: id }, "NOTHING_TO_UPDATE");
      jest.restoreAllMocks();
      network({ refuse: (part) => (part === "adsets-1" ? "Budget is too low" : null) });
      await refused(b, "update_ad_set", { campaign_id: id, budget_daily: 1 }, "ADSET_UPDATE_FAILED");
      expect((await list(b))[0].budget_daily).toBe(80);
    });

    it("archives after Meta has stopped it, and deletes for good when asked", async () => {
      const { b } = await ready();
      network({ refuse: (_p, body) => (body.status === "DELETED" ? "Not now" : null) });
      const id = await live(b);
      await refused(b, "delete_campaign", { campaign_id: id }, "META_STATUS_FAILED");
      expect((await list(b))[0].status).toBe("active");
      jest.restoreAllMocks();
      const { switched } = network();
      expect(await done(b, "delete_campaign", { campaign_id: id })).toMatchObject({ campaign_status: "archived" });
      expect(switched("DELETED")).toEqual(["campaigns-1"]);
      expect((await list(b))[0].status).toBe("archived");
      await refused(b, "publish_campaign", { campaign_id: id }, "CAMPAIGN_ARCHIVED");
      expect(await done(b, "delete_campaign", { campaign_id: id, force: true })).toMatchObject({ campaign_status: "deleted" });
      expect(await list(b)).toEqual([]);
    });

    it("does not hide a campaign that still runs when the account is gone", async () => {
      const { b, org } = await ready();
      network();
      const id = await live(b);
      await h.db.integrations.updateMany({ where: { organization_id: org.id }, data: { deleted_at: new Date() } });
      await refused(b, "delete_campaign", { campaign_id: id }, "MISSING_EXTERNAL_CREDS");
      await refused(b, "pause_campaign", { campaign_id: id }, "MISSING_EXTERNAL_CREDS");
      await refused(b, "sync_ad_insights", {}, "MISSING_EXTERNAL_CREDS");
    });

    it("deletes one ad", async () => {
      const { b } = await ready();
      const { switched } = network();
      const id = await live(b);
      const [ad] = (await row(id)).ad_sets[0].ads;
      await done(b, "delete_ad", { ad_id: ad.id });
      expect(switched("DELETED")).toEqual(["ads-1"]);
      expect((await list(b))[0].ad_sets[0].ads).toHaveLength(2);
      await refused(b, "pause_ad", { ad_id: ad.id }, "AD_NOT_FOUND");
    });
  });

  describe("boosting a post", () => {
    const post = (organization_id: string, over: object = {}) => h.db.posts.create({ data: { id: randomUUID(), organization_id, topic: "Star", content: "Our best day", state: "PUBLISHED", platform: "facebook", release_id: "5_77", ...over } as never });

    it("shows the very same post for some days", async () => {
      const { b, org } = await ready();
      const { sent, switched } = network();
      const p = await post(org.id);
      expect(await done(b, "boost_post", { post_id: p.id, budget_daily: 20, duration_days: 5, countries: ["EG"] })).toMatchObject({ launched: true });
      expect(sent("act_1/adcreatives")[0]).toMatchObject({ object_story_id: "5_77" });
      expect(sent("act_1/adsets")[0]).toMatchObject({ daily_budget: "2000", optimization_goal: "POST_ENGAGEMENT", end_time: expect.any(String) });
      expect(switched("ACTIVE")).toEqual(["ads-1", "adsets-1", "campaigns-1"]);
      const [c] = await list(b);
      expect(c).toMatchObject({ name: "Boost: Star", source: "boost", status: "active", ad_sets: [{ ads: [{ boosted: true }] }] });
      await refused(b, "update_ad", { ad_id: c.ad_sets[0].ads[0].id, headline: "x" }, "BOOSTED_POST");
      // It may be boosted once more later on.
      await done(b, "boost_post", { post_id: p.id, budget_daily: 20 });
      expect(await list(b)).toHaveLength(2);
    });

    it("takes a failed try away before the next one", async () => {
      const { b, org } = await ready();
      network({ refuse: (part) => (part === "adsets" ? "No" : null) });
      const p = await post(org.id);
      await refused(b, "boost_post", { post_id: p.id, budget_daily: 20 }, "ADSET_CREATE_FAILED");
      jest.restoreAllMocks();
      const { switched } = network();
      await done(b, "boost_post", { post_id: p.id, budget_daily: 20 });
      expect(switched("DELETED")).toEqual(["campaigns-1"]);
      expect(await list(b)).toHaveLength(1);
    });

    it("refuses what cannot be boosted", async () => {
      const { b, org } = await ready();
      network();
      await refused(b, "boost_post", { post_id: "x", budget_daily: 20 }, "POST_NOT_FOUND");
      await refused(b, "boost_post", { post_id: (await post(org.id, { release_id: null, state: "DRAFT" })).id, budget_daily: 20 }, "POST_NOT_PUBLISHED");
      await refused(b, "boost_post", { post_id: (await post(org.id, { platform: "linkedin" })).id, budget_daily: 20 }, "BOOST_UNSUPPORTED_PLATFORM");
      await refused(b, "boost_post", { post_id: (await post(org.id)).id }, "INVALID_BUDGET");
      expect(await h.db.ad_campaigns.count()).toBe(0);
    });
  });

  describe("reading from Meta", () => {
    const theirs = { campaigns: [{ id: "c1", name: "Theirs", status: "ACTIVE", effective_status: "ACTIVE", objective: "OUTCOME_SALES", daily_budget: "3000" }, { id: "c2", name: "Old", status: "ARCHIVED" }] };
    const their = (id: string, creative: object, over: object = {}) => ({ id, name: `Ad ${id}`, status: "ACTIVE", campaign_id: "c1", adset: { id: "s1", name: "Set", status: "ACTIVE" }, creative, ...over });

    it("brings campaigns with their ads and pictures, and changes them in place the next time", async () => {
      const { b } = await ready();
      network({ lists: { ...theirs, ads: [their("a1", { id: "k", title: "Hi", body: "There", thumbnail_url: "https://x.example/1.jpg" }), their("a2", { object_story_spec: { video_data: { image_url: "https://x.example/2.jpg" } } }), their("a3", { asset_feed_spec: { images: [{ url: "https://x.example/3.jpg" }] } }), their("lost", {}, { campaign_id: "zz" })] } });
      expect(await done(b, "sync_meta")).toMatchObject({ campaigns: 2, ads: 3 });
      expect(await done(b, "sync_meta")).toMatchObject({ campaigns: 2, ads: 3 });
      const all = await list(b);
      expect(all).toHaveLength(2);
      const c = all.find((x) => x.name === "Theirs")!;
      expect(c).toMatchObject({ status: "active", source: "meta", objective: "SALES", budget_daily: 30, currency: "EGP" });
      expect(c.ad_sets[0].ads.map((a: Row) => [a.headline, a.image_url])).toEqual([["Hi", "https://x.example/1.jpg"], ["Ad a2", "https://x.example/2.jpg"], ["Ad a3", "https://x.example/3.jpg"]]);
      expect(all.find((x) => x.name === "Old")!.status).toBe("archived");
      // One that was taken off the list stays off.
      await done(b, "delete_campaign", { campaign_id: c.id, force: true });
      await done(b, "sync_meta");
      expect(await list(b)).toHaveLength(1);
    });

    it("keeps our own words and picture of an ad we made", async () => {
      const { b } = await ready();
      network();
      const id = await make(b);
      await done(b, "publish_campaign", { campaign_id: id });
      jest.restoreAllMocks();
      network({ lists: { campaigns: [{ id: "campaigns-1", name: "Summer sale", status: "PAUSED" }], ads: [{ id: "ads-1", name: "x", status: "PAUSED", campaign_id: "campaigns-1", adset: { id: "adsets-1", status: "PAUSED" }, creative: { title: "small", thumbnail_url: "https://x.example/s.jpg" } }] } });
      await done(b, "sync_meta");
      expect((await list(b))[0]).toMatchObject({ id, status: "paused", ad_sets: [{ ads: [{ headline: "Headline 1", image_url: "https://img.example/1.png", status: "paused" }, {}, {}] }] });
    });

    it("lists the accounts and lets one be chosen", async () => {
      const { b } = await ready();
      network();
      expect(await done(b, "list_ad_accounts")).toMatchObject({ connected: true, selected: "act_1", accounts: [{ id: "act_1", active: true }, { id: "act_2", active: false, status: 2, currency: "USD" }] });
      expect(await done(b, "set_ad_account", { ad_account_id: "2" })).toMatchObject({ ad_account_id: "act_2" });
      expect((await done(b, "list_ad_accounts")).selected).toBe("act_2");
      await refused(b, "set_ad_account", { ad_account_id: "act_9" }, "unknown_ad_account");
      await refused(b, "set_ad_account", {}, "missing_ad_account_id");
      const { b: other } = await h.signedIn("none@example.com");
      expect(await done(other, "list_ad_accounts")).toMatchObject({ connected: false, accounts: [] });
      await refused(other, "sync_meta", {}, "not_connected");
    });
  });

  describe("care", () => {
    const numbers = (clicks: number, spend = 10, more: object = {}) => ({ impressions: "1000", reach: "800", clicks: String(clicks), spend: String(spend), ctr: String(clicks / 10), ...more });
    const running = async (over: object = {}) => {
      const who = await ready();
      network();
      const id = await make(who.b, over);
      await done(who.b, "publish_campaign", { campaign_id: id });
      jest.restoreAllMocks();
      return { ...who, id };
    };
    const care = () => h.app.get(AdCare);

    it("reads the numbers, compares the ads, and forgets nothing when Meta has none", async () => {
      const { b, id } = await running();
      network({ results: { "campaigns-1": numbers(60, 30, { actions: [{ action_type: "purchase", value: "3" }, { action_type: "like", value: "9" }] }), "ads-1": numbers(40), "ads-2": numbers(10), "ads-3": numbers(10) } });
      expect(await done(b, "sync_ad_insights")).toMatchObject({ campaigns: 1, ads: 3 });
      const [c] = await list(b);
      expect(c.metrics).toEqual({ impressions: 1000, reach: 800, clicks: 60, spend: 30, ctr: 6, conversions: 3 });
      expect(c.ad_sets[0].ads.map((a: Row) => [a.classification, a.score])).toEqual([["leading", 2], ["low", 0.5], ["low", 0.5]]);
      jest.restoreAllMocks();
      network();
      await care().results(id);
      expect((await list(b))[0].metrics.clicks).toBe(60);
    });

    it("pauses weak ads by itself only when that was switched on, and only after the days that were set", async () => {
      const { id } = await running();
      const weak = { results: { "ads-1": numbers(50), "ads-2": numbers(40), "ads-3": numbers(1) } };
      const { switched } = network(weak);
      const later = new Date(Date.now() + 4 * DAY);
      await care().optimize(later);
      expect(switched("PAUSED")).toEqual([]);
      await h.db.ad_campaigns.update({ where: { id }, data: { auto_optimize: true } });
      await care().optimize(new Date(Date.now() + DAY));
      expect(switched("PAUSED")).toEqual([]);
      await care().optimize(later);
      expect(switched("PAUSED")).toEqual(["ads-3"]);
      await care().optimize(later);
      expect(await h.db.ad_optimizations.count()).toBe(1);
    });

    it("never raises what a campaign may spend", async () => {
      const { b, id } = await running({ auto_optimize: true });
      const { calls } = network({ results: { "ads-1": numbers(50), "ads-2": numbers(40), "ads-3": numbers(1) } });
      await care().optimize(new Date(Date.now() + 4 * DAY));
      expect(calls.filter((c) => c.body.daily_budget)).toHaveLength(0);
      expect(await h.db.ad_optimizations.findFirst()).toMatchObject({ ad_campaign_id: id, ads_paused: 1, reason: "paused_underperformers_and_shifted_budget" });
      expect((await list(b))[0]).toMatchObject({ budget_daily: 50, last_care: { ads_paused: 1, moved: 16.67 } });
    });

    it("moves the budget of an ad set that is left empty, and the sum stays the same", async () => {
      const { b, org, id } = await running({ auto_optimize: true });
      const set = await h.db.ad_sets.create({ data: { organization_id: org.id, ad_campaign_id: id, name: "Second", remote_id: "s2", status: "ACTIVE", daily_budget: 3000, ads: { create: { organization_id: org.id, name: "Weak", remote_id: "w1", status: "ACTIVE" } } } });
      const { calls, switched } = network({ results: { "ads-1": numbers(50), "ads-2": numbers(40), "ads-3": numbers(45), w1: numbers(0) } });
      await care().optimize(new Date(Date.now() + 4 * DAY));
      expect(switched("PAUSED")).toEqual(["w1", "s2"]);
      expect(calls.filter((c) => c.body.daily_budget).map((c) => [c.path.split("/").pop(), c.body.daily_budget])).toEqual([["adsets-1", "8000"]]);
      expect(Number((await h.db.ad_sets.findUniqueOrThrow({ where: { id: set.id } })).daily_budget)).toBe(0);
      expect((await list(b))[0]).toMatchObject({ budget_daily: 80, last_care: { moved: 30 } });
    });

    it("leaves an ad alone that had no chance yet, and a workspace without the module", async () => {
      const { org } = await running({ auto_optimize: true });
      const { switched, calls } = network({ results: { "ads-1": numbers(50), "ads-2": numbers(0, 0) } });
      await off(org.id, "marketing");
      await care().optimize(new Date(Date.now() + 4 * DAY));
      expect(calls).toHaveLength(0);
      await h.db.workspace_modules.updateMany({ where: { organization_id: org.id }, data: { enabled: true } });
      await care().optimize(new Date(Date.now() + 4 * DAY));
      expect(switched("PAUSED")).toEqual([]);
      expect(await h.db.ad_optimizations.findFirst()).toMatchObject({ ads_paused: 0, reason: "no_action" });
    });

    it("learns once from a campaign that ended, and tells the AI the next time", async () => {
      const { b, id } = await running();
      await h.db.ad_campaigns.update({ where: { id }, data: { ends_on: new Date(Date.now() - 3 * DAY) } });
      const answer = { ads: [{ headline: "New", primary_text: "Text" }] };
      const { calls } = network({ answer, results: { "ads-1": numbers(50), "ads-2": numbers(40), "ads-3": numbers(1) } });
      await care().learn();
      const [c] = await list(b);
      expect(c).toMatchObject({ status: "completed", winning_patterns: { winning_ads: 2, scored_ads: 3, angle: "urgency", cta: "SHOP_NOW", best_headline: "Headline 1" } });
      const before = calls.length;
      await care().learn();
      expect(calls).toHaveLength(before);
      await done(b, "generate_campaign_ads", { name: "Next", objective: "SALES" });
      expect(calls.filter((x) => x.path.includes("chat")).pop()!.body.messages[0].content).toContain("PREVIOUS CAMPAIGNS PROVED (from 2 winning ads)");
      // Another workspace hears nothing of it.
      const { b: other } = await h.signedIn("other@example.com");
      await done(other, "generate_campaign_ads", { name: "Next", objective: "SALES" });
      expect(calls.filter((x) => x.path.includes("chat")).pop()!.body.messages[0].content).not.toContain("PROVED");
    });

    it("learns nothing from a campaign that never ran or has not ended", async () => {
      const { b } = await running({ end_date: "2099-01-01" });
      const draft = await make(b, { end_date: "2026-01-01" });
      network();
      await care().learn();
      expect(await h.db.ad_campaigns.count({ where: { evolved_at: { not: null } } })).toBe(0);
      expect((await list(b)).find((c) => c.id === draft)!.status).toBe("draft");
    });
  });

  it("keeps workspaces apart", async () => {
    const { b } = await ready();
    network();
    const id = await make(b);
    const [ad] = (await row(id)).ad_sets[0].ads;
    const { b: other, org } = await h.signedIn("other@example.com");
    await connect(org.id);
    for (const action of ["publish_campaign", "pause_campaign", "delete_campaign"]) await refused(other, action, { campaign_id: id }, "CAMPAIGN_NOT_FOUND");
    await refused(other, "update_ad_set", { campaign_id: id, budget_daily: 5 }, "CAMPAIGN_NOT_FOUND");
    for (const action of ["pause_ad", "activate_ad", "delete_ad"]) await refused(other, action, { ad_id: ad.id }, "AD_NOT_FOUND");
    expect(await list(other)).toEqual([]);
    await off(org.id, "marketing");
    await refused(other, "build_campaign", form, "module_disabled");
  });

  it("does not launch while the same campaign is being launched", async () => {
    const { b, org } = await ready();
    network();
    const id = await make(b);
    const all = h.app.get(AdCampaigns);
    const [one, two] = await Promise.allSettled([all.publish(org.id, id, {}), all.publish(org.id, id, {})]);
    expect([one.status, two.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect((await row(id)).remote_id).toBe("campaigns-1");
  });
});
