import { Cache } from "../src/common/redis";
import { UpkeepService } from "../src/insights/upkeep.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { classify, type Judged, lessons, pointsOf, scoreOf } from "../src/marketing/engagement/rules";
import { PostScores } from "../src/marketing/engagement/scores.service";
import { PostStats } from "../src/marketing/engagement/stats.service";
import { MarketingNumbers } from "../src/marketing/numbers.service";
import { WorkspacePrompts } from "../src/business/onboarding/prompts.service";
import type { Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { type Call, fake, type Harness, startApp } from "./harness";

const DAY = 86_400_000;

describe("the score of a post", () => {
  it("counts a comment twice, a share three times and, on Instagram, keeping it five times", () => {
    const m = { likes: 50, comments: 10, shares: 5, saves: 20 };
    expect(pointsOf("instagram", m)).toBe(185);
    expect(pointsOf("facebook", m)).toBe(85);
    expect(pointsOf("linkedin", {})).toBe(0);
  });

  it("weighs engagement 0.6 and reach 0.4 against what is usual", () => {
    expect(scoreOf("instagram", { reach: 2000, likes: 50, comments: 10, shares: 5, saves: 20 }, 1000, 100)).toEqual({ points: 185, reach_index: 2, engagement_index: 1.85, score: 1.91, classification: "leading" });
    expect(scoreOf("facebook", { reach: 100, likes: 10 }, 0, 0)).toEqual({ points: 10, reach_index: null, engagement_index: null, score: null, classification: null });
    expect(scoreOf("facebook", { reach: 100, likes: 10 }, 300, 0)).toMatchObject({ reach_index: 0.3333, score: null, classification: null });
  });

  it.each([
    [1, 1, 1.2001, "leading"], [1, 1, 1.2, "low"], [2, 1, 1.4, "leading"], [0.8999, 1, 0.96, "promising"], [0.9, 1, 0.96, "low"], [0.95, 3, 2.18, "low"], [0.1, 5, 3.04, "promising"],
    [1, 0.9999, 1, "bubble"], [5, 0.1, 2.06, "bubble"], [0.9999, 0.9999, 1, "low"], [0, 0, 0, "low"],
  ])("reach %d, engagement %d, score %d is %s", (reach, engagement, score, name) => expect(classify(reach, engagement, score)).toBe(name));
});

describe("what the best posts teach", () => {
  const post = (classification: string, made: object = {}, platform = "instagram"): Judged => ({ classification, platform, made: made as Record<string, unknown> });
  const many = (n: number, of: Judged): Judged[] => Array.from({ length: n }, () => of);
  const library = { image_base_style: "clean", image_templates: { instagram: { lighting: "soft", aspect_ratio: "1:1" } }, caption_templates: { instagram: "Hook, story, invitation" } };

  it("needs ten judged posts, a winner, and something new", () => {
    const good = { lighting: "golden hour" };
    expect(lessons(many(9, post("leading", good)), library)).toBeNull();
    expect(lessons(many(10, post("low", good)), library)).toBeNull();
    expect(lessons(many(10, post("leading", { lighting: "SOFT" })), library)).toBeNull();
    expect(lessons(many(10, post("leading", good)), library)).toEqual({ image_templates: { instagram: { lighting: "golden hour", aspect_ratio: "1:1" } } });
  });

  it("changes each channel by its own posts and keeps the rest", () => {
    const next = lessons([...many(6, post("leading", { hook_angle: "myth", cta_id: "book" })), ...many(4, post("promising", { composition: "flat lay" }, "facebook"))], library);
    expect(next).toEqual({ caption_templates: { instagram: { template: "Hook, story, invitation", proven_hook: "myth", proven_cta_id: "book" } }, image_templates: { instagram: library.image_templates.instagram, facebook: { composition: "flat lay" } } });
  });

  it("counts the posts that say nothing, so one cannot decide for all", () => {
    expect(lessons([...many(5, post("leading", { image_style: "neon" })), ...many(5, post("leading"))], library)).toBeNull();
    expect(lessons([...many(6, post("leading", { image_style: "neon" })), ...many(4, post("leading"))], library)).toEqual({ image_base_style: "neon" });
    // A style that wins on one channel only says nothing about the others.
    expect(lessons([...many(5, post("leading", { image_style: "neon" })), ...many(5, post("leading", { image_style: "paper" }, "facebook"))], library)).toBeNull();
  });
});

describe("the page of the business", () => {
  const env = environment();
  let h: Harness;
  const { runner, says, connect, off, told, customer } = books(() => h);
  const { done, refused, act } = runner("marketing");
  const keep = { id: process.env.FACEBOOK_APP_ID, secret: process.env.FACEBOOK_APP_SECRET };

  beforeAll(async () => {
    env.start();
    Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", FACEBOOK_APP_ID: "app", FACEBOOK_APP_SECRET: "secret" });
    h = await startApp();
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    env.end();
    for (const [name, v] of [["FACEBOOK_APP_ID", keep.id], ["FACEBOOK_APP_SECRET", keep.secret]] as const) if (v === undefined) delete process.env[name]; else process.env[name] = v;
    await h.app.close();
  });

  const page = (org: string, over: object = {}) =>
    h.app.get(IntegrationsService).create(org, "facebook", { name: "Shop", provider_identifier: "u1", access_token: "user", additional_settings: { selected_page_id: "77", pages: [{ id: "77", name: "The Shop", access_token: "page-token", picture: { data: { url: "https://cdn/p.png" } } }] }, ...over } as never);
  const insta = (org: string) => h.app.get(IntegrationsService).create(org, "instagram", { name: "Shop IG", username: "theshop", provider_identifier: "99", access_token: "ig-token", profile_picture: "https://cdn/i.png" } as never);
  const RIGHTS = ["pages_manage_engagement", "pages_read_user_content"];
  /** What the network answers, by the end of the address; the rights of the page come by themselves. */
  const net = (answers: Record<string, object | ((call: Call) => object | undefined)>, scopes: string[] | null = RIGHTS) =>
    fake((call) => {
      if (call.path.endsWith("/debug_token")) return scopes ? { data: { scopes } } : { status: 400 };
      const hit = Object.entries(answers).find(([end]) => call.path.endsWith(end));
      return hit ? (typeof hit[1] === "function" ? hit[1](call) : hit[1]) : { status: 404, error: { message: `no answer for ${call.path}` } };
    });
  const published = (organization_id: string, integration_id: string, n: number | string, over: object = {}, metric?: object) =>
    h.db.posts.create({ data: { id: `post${n}`, organization_id, integration_id, state: "PUBLISHED", content: `Post ${n}`, topic: `Topic ${n}`, release_id: `77_${n}`, published_at: new Date(), ...over, ...(metric ? { metric: { create: metric } } : {}) } as never });

  describe("the feed", () => {
    it("shows the page of Facebook and what may be done with it", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      const calls = net({ "/77/published_posts": { data: [{ id: "77_1", message: "Hello", created_time: "2026-12-01T10:00:00+0000", full_picture: "https://cdn/a.jpg", permalink_url: "https://fb/1", likes: { summary: { total_count: 4 } }, comments: { summary: { total_count: 2 } }, shares: { count: 1 } }, { id: "77_2" }] } });
      const feed = await done(b, "list_feed");
      expect(feed).toMatchObject({ platform: "facebook", supported: true, canModerate: true, canReadNames: true, page: { id: "77", name: "The Shop", picture: "https://cdn/p.png" } });
      expect(feed.posts).toEqual([
        { id: "77_1", text: "Hello", imageUrl: "https://cdn/a.jpg", permalink: "https://fb/1", createdAt: "2026-12-01T10:00:00+0000", likeCount: 4, commentCount: 2, shareCount: 1 },
        { id: "77_2", text: "", imageUrl: null, permalink: null, createdAt: null, likeCount: 0, commentCount: 0, shareCount: 0 },
      ]);
      expect(calls.find((c) => c.path.endsWith("published_posts"))!.query.get("access_token")).toBe("page-token");
    });

    it("says what is not allowed, and nothing about what it could not find out", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      net({ published_posts: { data: [] } }, ["pages_show_list"]);
      expect(await done(b, "list_feed")).toMatchObject({ canModerate: false, canReadNames: false });
      await h.app.get(Cache).redis.flushdb();
      const again = await h.signedIn("two@example.com", "ADMIN", org.id);
      net({ published_posts: { data: [] } }, null);
      const feed = await done(again.b, "list_feed");
      expect(feed.canModerate).toBe(false);
      expect(feed).not.toHaveProperty("canReadNames");
    });

    it("shows Instagram with the picture of a video", async () => {
      const { b, org } = await h.signedIn();
      await insta(org.id);
      net({ "/99/media": { data: [{ id: "1", caption: "Reel", media_type: "VIDEO", media_url: "https://cdn/v.mp4", thumbnail_url: "https://cdn/v.jpg", permalink: "https://ig/1", timestamp: "2026-12-02T10:00:00+0000", like_count: 3, comments_count: 1 }, { id: "2", media_type: "IMAGE", media_url: "https://cdn/2.jpg" }] } });
      const { posts, canModerate } = await done(b, "list_feed", { platform: "instagram" });
      expect(canModerate).toBe(true);
      expect(posts[0]).toMatchObject({ imageUrl: "https://cdn/v.jpg", mediaType: "VIDEO", likeCount: 3, commentCount: 1 });
      expect(posts[1].imageUrl).toBe("https://cdn/2.jpg");
    });

    it("asks nobody when no account is connected, and says which networks cannot be read", async () => {
      const { b } = await h.signedIn();
      const calls = net({});
      expect(await done(b, "list_feed", { platform: "instagram" })).toMatchObject({ supported: true, posts: [] });
      expect(await done(b, "list_feed", { platform: "x" })).toMatchObject({ supported: false, message: "Connect X to read your posts." });
      expect((await done(b, "list_feed", { platform: "linkedin" })).message).toContain("publish-only");
      expect((await done(b, "list_feed", { platform: "tiktok" })).message).toContain("TikTok videos");
      for (const platform of ["myspace", "__proto__", "constructor"]) expect(await done(b, "list_feed", { platform })).toMatchObject({ supported: false, message: "This platform isn’t supported in the feed." });
      expect(calls).toHaveLength(0);
    });

    it("reads X, or says that its plan does not allow it", async () => {
      const { b, org } = await h.signedIn();
      await h.app.get(IntegrationsService).create(org.id, "twitter", { name: "X", username: "shop", provider_identifier: "5", access_token: "xt" } as never);
      const calls = net({ "/users/5/tweets": { data: [{ id: "8", text: "Hi", created_at: "2026-12-01T10:00:00Z", public_metrics: { like_count: 2, reply_count: 1, retweet_count: 3 } }] } });
      expect((await done(b, "list_feed", { platform: "x" })).posts).toEqual([{ id: "8", text: "Hi", imageUrl: null, permalink: "https://x.com/shop/status/8", createdAt: "2026-12-01T10:00:00Z", likeCount: 2, commentCount: 1, shareCount: 3 }]);
      expect(calls[0].auth).toBe("Bearer xt");
      net({ "/users/5/tweets": { status: 403 } });
      expect((await done(b, "list_feed", { platform: "x" })).message).toContain("paid X API plan");
    });

    it("tells what Meta said, without the key", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      net({ published_posts: { status: 400, error: { message: "Something is off", code: 1 } } });
      expect((await refused(b, "list_feed", {}, "meta_error")).message).toBe("Facebook refused: Something is off");
    });

    it("uses the account that was picked, never one of another workspace", async () => {
      const { b, org } = await h.signedIn();
      const other = await h.signedIn("other@example.com");
      await page(org.id);
      const second = await page(org.id, { provider_identifier: "u2", additional_settings: { selected_page_id: "88", pages: [{ id: "88", name: "Second", access_token: "t88" }] } });
      const foreign = await page(other.org.id, { additional_settings: { selected_page_id: "66", pages: [{ id: "66", access_token: "t66" }] } });
      net({ published_posts: { data: [] } });
      expect((await done(b, "list_feed", { integration_id: second.id })).page.id).toBe("88");
      expect((await done(b, "list_feed", { integration_id: foreign.id })).page.id).toBe("77");
    });
  });

  describe("comments", () => {
    const talk = { data: [
      { id: "1_3", message: "Later", created_time: "2026-12-03T10:00:00+0000", from: { id: "77", name: "The Shop" } },
      { id: "1_1", message: "How much?", created_time: "2026-12-01T10:00:00+0000", like_count: 2, comments: { data: [{ id: "1_9", message: "Two", created_time: "2026-12-02T12:00:00+0000" }, { id: "1_8", message: "One", created_time: "2026-12-02T10:00:00+0000", from: { id: "u5", name: "Omar" } }] } },
    ] };

    it("reads them oldest first with their answers, and fills in the names it was told", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      await h.db.comment_records.create({ data: { organization_id: org.id, platform: "facebook", comment_id: "1_1", post_id: "77_1", author_name: "Mona" } });
      const calls = net({ "/77_1/comments": talk });
      const { comments, page: who } = await done(b, "list_post_comments", { post_id: "77_1" });
      expect(comments.map((c: Row) => [c.id, c.author, c.fromPage])).toEqual([["1_1", "Mona", false], ["1_3", "The Shop", true]]);
      expect(comments[0].replies.map((c: Row) => [c.id, c.author, c.parentId])).toEqual([["1_8", "Omar", "1_1"], ["1_9", null, "1_1"]]);
      expect(who.name).toBe("The Shop");
      expect(calls.find((c) => c.path.endsWith("/comments"))!.query.get("filter")).toBe("toplevel");
      await refused(b, "list_post_comments", {}, "missing_post_id");
      await refused(b, "list_post_comments", { post_id: "../me" }, "missing_post_id");
      await refused(b, "list_post_comments", { post_id: "1", platform: "tiktok" }, "unsupported_platform");
      await refused(b, "list_post_comments", { post_id: "1", platform: "instagram" }, "MISSING_EXTERNAL_CREDS");
    });

    it("brings back the comments that Instagram stops listing once they are hidden", async () => {
      const { b, org } = await h.signedIn();
      await insta(org.id);
      net({ "/500": { success: true } });
      expect(await done(b, "hide_comment", { platform: "instagram", comment_id: "500", post_id: "9" })).toMatchObject({ hidden: true });
      await h.db.comment_records.create({ data: { organization_id: org.id, platform: "instagram", comment_id: "501", post_id: "9", hidden: true } });
      net({
        "/9/comments": { data: [{ id: "400", text: "Nice", username: "mona", timestamp: "2026-12-02T10:00:00+0000" }, { id: "401", text: "Thanks", username: "theshop", timestamp: "2026-12-03T10:00:00+0000" }] },
        "/500": { id: "500", text: "Bad", username: "troll", timestamp: "2026-12-01T10:00:00+0000" }, "/501": { id: "501", text: "Worse", username: "troll", parent_id: "400", timestamp: "2026-12-04T10:00:00+0000" },
      });
      const { comments } = await done(b, "list_post_comments", { platform: "instagram", post_id: "9" });
      expect(comments.map((c: Row) => [c.id, c.hidden, c.fromPage])).toEqual([["500", true, false], ["400", false, false], ["401", false, true]]);
      expect(comments[1].replies).toMatchObject([{ id: "501", hidden: true }]);
      net({ "/500": { success: true } });
      expect(await done(b, "hide_comment", { comment_id: "500", hidden: false })).toMatchObject({ hidden: false });
      expect(await h.db.comment_records.findFirst({ where: { comment_id: "500" } })).toMatchObject({ hidden: false, post_id: "9" });
    });

    it("answers on the right network and shows the answer even when it cannot be read back", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      await insta(org.id);
      let calls = net({ "/1_1/comments": { id: "1_50" }, "/1_50": { id: "1_50", message: "Ten pounds", created_time: "2026-12-05T10:00:00+0000" } });
      expect(await done(b, "reply_comment", { comment_id: "1_1", message: " Ten pounds " })).toMatchObject({ platform: "facebook", parent_id: "1_1", comment_id: "1_50", comment: { text: "Ten pounds", fromPage: true }, page: { id: "77" } });
      expect(calls[0].body).toEqual({ message: "Ten pounds", access_token: "page-token" });
      calls = net({ "/400/replies": { id: "402" }, "/402": { status: 500 } });
      expect(await done(b, "reply_comment", { platform: "facebook", comment_id: "400", message: "Hi" })).toMatchObject({ platform: "instagram", comment_id: "402", comment: null });
      expect(calls[0].path).toBe("graph.instagram.com/v22.0/400/replies");
      await refused(b, "reply_comment", { message: "Hi" }, "missing_comment_id");
      await refused(b, "reply_comment", { comment_id: "400", message: "  " }, "missing_message");
      net({ "/9/comments": { id: "403" }, "/403": { id: "403", text: "New", username: "theshop" } });
      expect(await done(b, "comment_on_post", { platform: "instagram", post_id: "9", message: "New" })).toMatchObject({ comment: { text: "New", fromPage: true } });
      await refused(b, "comment_on_post", { platform: "facebook", post_id: "9", message: "New" }, "unsupported_platform");
      await refused(b, "comment_on_post", { platform: "instagram", message: "New" }, "missing_input");
    });

    it("likes, hides and deletes, and explains what a network does not allow", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      await insta(org.id);
      net({ "/1_1/likes": { success: true }, "/400/likes": { status: 400, error: { message: "Unsupported post request" } } });
      expect(await done(b, "like_comment", { comment_id: "1_1" })).toMatchObject({ status: "ok" });
      expect((await refused(b, "like_comment", { comment_id: "400" }, "IG_LIKE_UNSUPPORTED")).message).toContain("Instagram app");
      net({ "/1_1": { status: 403, error: { code: 200, message: "(#200) Permissions error" } } });
      expect((await refused(b, "hide_comment", { comment_id: "1_1" }, "NEEDS_ENGAGEMENT_PERMISSION")).message).toContain("Reconnect Facebook");
      // Nothing is remembered as hidden when it was refused.
      expect(await h.db.comment_records.count()).toBe(0);
      const calls = net({ "/1_1": { success: true } });
      await done(b, "hide_comment", { comment_id: "1_1", post_id: "77_1" });
      expect(calls[0].body).toMatchObject({ is_hidden: "true" });
      await done(b, "delete_comment", { comment_id: "1_1" });
      expect(await h.db.comment_records.count()).toBe(0);
      net({ "/1_1": { status: 400, error: { message: "Gone" } } });
      await refused(b, "delete_comment", { comment_id: "1_1" }, "meta_error");
      await refused(b, "delete_comment", {}, "missing_comment_id");
    });

    it("changes and deletes a live post of Facebook, here too", async () => {
      const { b, org } = await h.signedIn();
      const card = await page(org.id);
      await published(org.id, card.id, 1);
      const calls = net({ "/77_1": { success: true } });
      await done(b, "edit_page_post", { post_id: "77_1", message: "Better" });
      expect(calls[0].body).toMatchObject({ message: "Better" });
      expect((await h.db.posts.findUniqueOrThrow({ where: { id: "post1" } })).content).toBe("Better");
      await done(b, "delete_page_post", { post_id: "77_1" });
      await refused(b, "delete_page_post", {}, "missing_post_id");
      await refused(b, "edit_page_post", { post_id: "77_1" }, "missing_input");
    });
  });

  describe("the numbers of a page", () => {
    it("gives the days, one by one when a name is gone", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      await insta(org.id);
      const calls = net({
        "/77": { name: "The Shop", followers_count: 900 },
        "/77/insights": ({ query }) => (query.get("metric")!.includes(",") ? { status: 400 } : query.get("metric") === "page_views_total" ? { status: 400 } : { data: [{ name: query.get("metric"), values: [{ value: 3, end_time: "2026-12-01T08:00:00+0000" }, { value: 4, end_time: "2026-12-02T08:00:00+0000" }] }] }),
        "/99": { username: "theshop", followers_count: 50, media_count: 7 },
        "/99/insights": ({ query }) => (query.get("metric_type") ? { data: [{ name: "profile_views", total_value: { value: 12 } }] } : { data: [{ name: "reach", values: [{ value: 5, end_time: "2026-12-01T08:00:00+0000" }] }] }),
      });
      const fb = await done(b, "page_insights", { days: 500 });
      expect(fb).toMatchObject({ followers: 900, media_count: null, days: 90, totals: [] });
      expect(fb.series.map((s: Row) => [s.metric, s.label, s.total])).toEqual([["page_post_engagements", "Post engagements", 7], ["page_daily_follows", "New follows", 7]]);
      expect(Number(calls.find((c) => c.path.endsWith("/77/insights"))!.query.get("until")) - Number(calls.find((c) => c.path.endsWith("/77/insights"))!.query.get("since"))).toBe(90 * 86_400);
      expect(await done(b, "page_insights", { platform: "instagram" })).toMatchObject({ days: 28, media_count: 7, series: [{ metric: "reach", total: 5, points: [{ date: "2026-12-01", value: 5 }] }], totals: [{ metric: "profile_views", label: "Profile views", total: 12 }] });
      await refused(b, "page_insights", { platform: "x" }, "UNSUPPORTED_PLATFORM");
      net({});
      await refused(b, "page_insights", {}, "INSIGHTS_UNAVAILABLE");
      expect((await done(b, "get_stats", { scope: "both", platform: "facebook" })).account).toMatchObject({ status: "error", reason_code: "INSIGHTS_UNAVAILABLE" });
    });

    it("needs an account", async () => {
      const { b } = await h.signedIn();
      await refused(b, "page_insights", {}, "MISSING_EXTERNAL_CREDS");
      await refused(b, "get_stats", { scope: "account" }, "MISSING_EXTERNAL_CREDS");
      await refused(b, "get_stats", { scope: "everything" }, "INVALID_FIELDS");
    });
  });

  describe("judging posts", () => {
    const usual = (organization_id: string) => h.db.account_averages.create({ data: { organization_id, account_key: "facebook:77", platform: "facebook", avg_reach: 100, avg_points: 10 } });
    const numbers = (likes: number, reach = 200) => ({
      "/insights": { data: [{ name: "post_total_media_view_unique", values: [{ value: reach }] }, { name: "post_reactions_by_type_total", values: [{ value: { like: likes, love: 0 } }] }, { name: "post_video_views", values: [{ value: 6 }] }] },
      "/77_1": { shares: { count: 2 }, comments: { summary: { total_count: 1 } }, likes: { summary: { total_count: 1 } } },
    });

    it("judges a post when its numbers are read, and tells about new reactions once", async () => {
      const { b, org } = await h.signedIn();
      const card = await page(org.id);
      await usual(org.id);
      await published(org.id, card.id, 1);
      net(numbers(20));
      expect(await done(b, "sync_insights", { post_ids: ["77_1", "77_999"] })).toMatchObject({ platform: "facebook", synced: 1, counts: { leading: 1, unclassified: 0 } });
      const metric = await h.db.post_metrics.findUniqueOrThrow({ where: { post_id: "post1" } });
      // 20 reactions, 1 comment and 2 shares.
      expect(metric).toMatchObject({ reach: 200, likes: 20, comments: 1, shares: 2, video_views: 6, points: 28, classification: "leading", reactions_breakdown: { like: 20 } });
      expect(Number(metric.score)).toBe(2.48);
      expect(await told("engagement_reaction")).toBe(0);
      net(numbers(23));
      await h.app.get(PostStats).hourly();
      await h.app.get(PostStats).hourly();
      const [news, ...more] = await h.db.notifications.findMany({ where: { type: "engagement_reaction" } });
      expect(news.content).toBe("3 new reactions on “Topic 1”");
      expect(more).toHaveLength(0);
      expect(await done(b, "sync_insights", { post_ids: [] })).toMatchObject({ synced: 0, note: "no_post_ids" });
      await refused(b, "sync_insights", { platform: "instagram", post_ids: ["1"] }, "MISSING_EXTERNAL_CREDS");
    });

    it("keeps the old numbers when both answers fail, and uses the post itself when only its insights do", async () => {
      const { org } = await h.signedIn();
      const card = await page(org.id);
      await published(org.id, card.id, 1, {}, { likes: 9, reach: 50 });
      net({});
      await h.app.get(UpkeepService).postMetric("post1");
      expect(await h.db.post_metrics.findUnique({ where: { post_id: "post1" } })).toMatchObject({ likes: 9, reach: 50, scored_at: null });
      net({ "/77_1": { likes: { summary: { total_count: 11 } }, comments: { summary: { total_count: 2 } } } });
      await h.app.get(UpkeepService).postMetric("post1");
      expect(await h.db.post_metrics.findUnique({ where: { post_id: "post1" } })).toMatchObject({ likes: 11, comments: 2, reach: 50, classification: null });
    });

    it("works out what is usual from the last thirty days of each account", async () => {
      const { org } = await h.signedIn();
      const card = await page(org.id);
      const at = (days: number) => new Date(Date.now() - days * DAY);
      await published(org.id, card.id, 1, {}, { reach: 100, points: 10, scored_at: at(1) });
      await published(org.id, card.id, 2, {}, { reach: 201, points: 25, scored_at: at(29) });
      await published(org.id, card.id, 3, {}, { reach: 9000, points: 900, scored_at: at(31) });
      await published(org.id, card.id, 4, {}, { reach: 9000, points: 900 });
      await h.app.get(PostScores).averages();
      const rows = await h.db.account_averages.findMany();
      expect(rows.map((r) => [r.account_key, r.platform, Number(r.avg_reach), Number(r.avg_points), r.posts_count])).toEqual([["facebook:77", "facebook", 150.5, 17.5, 2]]);
      await h.app.get(PostScores).averages();
      expect(await h.db.account_averages.count()).toBe(1);
    });

    it("judges numbers somebody brings, and keeps them only when asked", async () => {
      const { b, org } = await h.signedIn();
      const card = await page(org.id);
      await usual(org.id);
      await published(org.id, card.id, 1);
      const posts = [{ post_id: "post1", platform: "facebook", reach: 200, reactions: 20 }, { platform: "facebook", reach: 200, reactions: 1 }, { post_ref: "nobody", platform: "facebook", reach: 10, reactions: 30 }];
      const seen = await done(b, "get_stats", { posts });
      expect(seen).toMatchObject({ scope: "posts", avg_reach: 100, avg_tep: 10, has_baseline: true, scores_written: 0, counts: { leading: 1, promising: 1, bubble: 1, low: 0, unclassified: 0 } });
      expect(await h.db.post_metrics.count()).toBe(0);
      expect((await done(b, "get_stats", { posts, write_scores: true })).scores_written).toBe(1);
      expect(await h.db.post_metrics.findUnique({ where: { post_id: "post1" } })).toMatchObject({ reach: 200, likes: 20, classification: "leading" });
      // Without a page nothing is usual yet.
      expect(await done(b, "get_stats", { posts: [{ reach: 5, reactions: 5 }] })).toMatchObject({ page_id: "default", has_baseline: false, counts: { unclassified: 1 } });
    });

    it("gives what is kept, and reads it from the network when asked", async () => {
      const { b, org } = await h.signedIn();
      const card = await page(org.id);
      await published(org.id, card.id, 1, {}, { reach: 100, likes: 5, classification: "low", score: 0.5, scored_at: new Date() });
      await published(org.id, card.id, 2, {}, { reach: 100, classification: "leading", scored_at: new Date(Date.now() - 10 * DAY) });
      expect(await done(b, "get_stats", {})).toMatchObject({ counts: { leading: 1, low: 1 }, posts: [{ post_id: "post1", external_post_id: "77_1", reactions: 5, post_score: 0.5 }, { post_id: "post2" }] });
      expect((await done(b, "get_stats", { since: Math.floor((Date.now() - 2 * DAY) / 1000) })).posts).toHaveLength(1);
      net({ "/77_1/insights": numbers(8)["/insights"], "/77_1": {} });
      expect(await done(b, "get_stats", { post_ids: ["77_1"] })).toMatchObject({ synced: 1, sync_error: null, posts: [{ post_id: "post1", reactions: 8 }] });
      // A network that is not connected does not hide what is kept.
      const failed = await done(b, "get_stats", { platform: "instagram", post_ids: ["77_1"] });
      expect(failed.sync_error).toContain("Connect Instagram");
      expect(failed.posts).toHaveLength(1);
      expect((await act(b, "get_stats", { since: "yesterday" })).status).toBe(422);
    });

    it("lets the library learn every week, by adding a version", async () => {
      const { org } = await h.signedIn();
      const card = await page(org.id);
      await h.db.workspace_prompts.create({ data: { organization_id: org.id, version: 1, brand_voice_block: "Warm", caption_templates: { facebook: { template: "Hook" } }, is_active: true } });
      for (let i = 0; i < 10; i++) await published(org.id, card.id, i, { platform: "facebook", lineage: { hook_angle: "myth", lighting: "candle" } }, { classification: "leading", scored_at: new Date() });
      await h.app.get(PostScores).evolve();
      const active = (await h.app.get(WorkspacePrompts).active(org.id))!;
      expect(active).toMatchObject({ version: 2, generated_by: "weekly_evolution", brand_voice_block: "Warm", caption_templates: { facebook: { template: "Hook", proven_hook: "myth" } }, image_templates: { facebook: { lighting: "candle" } } });
      // The same lesson twice is no news, and a section that is off learns nothing.
      await h.app.get(PostScores).evolve();
      expect(await h.db.workspace_prompts.count()).toBe(2);
      await h.db.posts.updateMany({ data: { lineage: { hook_angle: "numbers" } } });
      await off(org.id, "marketing");
      await h.app.get(PostScores).evolve();
      expect(await h.db.workspace_prompts.count()).toBe(2);
    });
  });

  describe("news about comments", () => {
    it("tells about a comment once, however often it is seen, and not about old ones or our own", async () => {
      const { b, org } = await h.signedIn();
      const card = await page(org.id);
      await published(org.id, card.id, 1);
      const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
      const calls = net({ "/77_1/comments": { data: [
        { id: "1_1", message: "Is it open?", created_time: at(5), from: { id: "u1", name: "Mona" } }, { id: "1_2", message: "Old", created_time: at(200), from: { id: "u2", name: "Omar" } },
        { id: "1_3", message: "Ours", created_time: at(5), from: { id: "77", name: "The Shop" } }, { id: "1_4", message: "No time", from: { id: "u3", name: "Sara" } },
      ] } });
      await h.app.get(PostStats).poll();
      await h.app.get(PostStats).poll();
      const news = await h.db.notifications.findMany({ where: { type: "engagement_comment" } });
      expect(news.map((n) => n.content)).toEqual(["New comment on Facebook from Mona: Is it open?"]);
      const { body } = await b.get("/api/notifications?scope=marketing&kind=comments");
      expect(body).toMatchObject({ items: [{ type: "engagement_comment" }], kinds: { comments: 1, reactions: 0, mentions: 0, published: 0 } });
      expect((await b.get("/api/notifications?scope=marketing&kind=reactions")).body.items).toEqual([]);
      const before = calls.length;
      await off(org.id, "marketing");
      await h.app.get(PostStats).poll();
      expect(calls).toHaveLength(before);
    });
  });

  describe("a suggested reply", () => {
    const comment = { platform: "facebook", comment_text: "How much is it?", comment_id: "1_1" };

    it("writes one and sees who wants to buy", async () => {
      const { b } = await h.signedIn("staff@example.com", "USER");
      const calls = says({ reply_suggestion: " Ten pounds. ", detected_lead: true, lead_intent_signals: ["asked the price", 5], sentiment_assessment: "curious", follow_up_action: "call_them" });
      expect(await done(b, "suggest_reply", comment)).toEqual({
        status: "ok", reply_suggestion: "Ten pounds.", detected_lead: true, lead_intent_signals: ["asked the price"], sentiment_assessment: "neutral", follow_up_action: "route_to_sales", posted: false, posted_reason: null, ai_failure: false, ai_error: null,
      });
      expect(calls).toHaveLength(1);
      await refused(b, "suggest_reply", {}, "MISSING_COMMENT");
    });

    it("posts only what somebody asked to be posted, and what was read goes out as it is", async () => {
      const { b, org } = await h.signedIn();
      await page(org.id);
      const calls = net({ "/1_1/comments": { id: "1_9" }, "/1_9": { id: "1_9" } });
      expect(await done(b, "suggest_reply", { reply_text: "Come by", comment_id: "1_1", post_reply: true })).toMatchObject({ posted: true, posted_reason: null, detected_lead: false, reply_suggestion: "Come by" });
      expect(calls.some((c) => c.path.includes("openai"))).toBe(false);
      net({ "/1_1/comments": { status: 403, error: { code: 200, message: "Permissions error" } } });
      expect(await done(b, "suggest_reply", { reply_text: "Come by", comment_id: "1_1", post_reply: true })).toMatchObject({ posted: false, posted_reason: "NEEDS_ENGAGEMENT_PERMISSION" });
    });

    it("says so when the AI is down", async () => {
      const { b } = await h.signedIn();
      says(null);
      expect(await done(b, "suggest_reply", { ...comment, post_reply: true })).toMatchObject({ status: "ok", reply_suggestion: "", ai_failure: true, posted: false });
    });
  });

  describe("an email to customers", () => {
    const words = { subject: "Friday", body: "We open on Fridays." };
    async function shop() {
      const { b, org } = await h.signedIn();
      const old = new Date(Date.now() - 60 * DAY);
      await customer(org.id, { name: "Mona Adel", email: "mona@example.com", lifecycle: "customer", customer_tier: "Gold", created_at: old, last_interaction: old });
      await customer(org.id, { name: "Omar", email: "omar@example.com", lifecycle: "customer", last_interaction: new Date() });
      await customer(org.id, { name: "Sara", email: "sara@example.com", lifecycle: "customer", created_at: old });
      await customer(org.id, { name: "Lead", email: "lead@example.com", status: "lead" });
      return { b, org };
    }

    it("counts the groups of customers", async () => {
      const { b } = await shop();
      expect((await b.get("/api/marketing/email/status")).body.segments).toEqual({ all: 3, active: 1, new: 1, vip: 1 });
      expect((await b.post("/api/marketing/email/audience", { segment: "vip" })).body).toMatchObject({ count: 1, sample: [{ email: "mona@example.com" }] });
      expect((await b.post("/api/marketing/email/audience", { to_email: "Someone@Example.com" })).body).toMatchObject({ count: 1, sample: [{ email: "someone@example.com" }] });
      expect((await b.post("/api/marketing/email/audience", {})).body.count).toBe(4);
    });

    it("sends to a group in the steady way of every other email", async () => {
      const { b, org } = await shop();
      await refused(b, "send_email", words, "MISSING_EXTERNAL_CREDS");
      await connect(org.id, "sendgrid");
      const sent = await done(b, "send_email", { ...words, segment: "vip" });
      expect(sent).toMatchObject({ recipients: 1, segment: "vip" });
      expect(await h.db.email_campaigns.findUnique({ where: { id: sent.email_id } })).toMatchObject({ status: "scheduled", audience: { segment: "vip" }, body: "Hi {{name}},\n\nWe open on Fridays.", language: "en" });
      expect(await done(b, "send_email", { subject: "الجمعة", body: "نفتح يوم الجمعة" })).toMatchObject({ recipients: 3, segment: "all" });
      expect((await h.db.email_campaigns.findFirst({ where: { subject: "الجمعة" } }))!.body).toContain("مرحبًا {{name}}،");
      expect(await done(b, "send_email", { ...words, to_email: "one@example.com" })).toMatchObject({ recipients: 1, segment: null });
    });

    it("refuses an empty email, a wrong address and somebody who asked to stop", async () => {
      const { b, org } = await shop();
      await connect(org.id, "sendgrid");
      await refused(b, "send_email", { subject: "Hi" }, "MISSING_CONTENT");
      await refused(b, "send_email", { ...words, to_email: "nobody" }, "NO_RECIPIENTS");
      await h.db.email_optouts.create({ data: { organization_id: org.id, email: "one@example.com" } });
      await refused(b, "send_email", { ...words, to_email: "One@example.com" }, "NO_RECIPIENTS");
      const staff = await h.signedIn("staff@example.com", "USER", org.id);
      expect((await act(staff.b, "send_email", words)).status).toBe(403);
      expect(await h.db.email_campaigns.count()).toBe(0);
    });
  });

  it("puts the state of the work beside the numbers", async () => {
    const { b, org } = await h.signedIn();
    const card = await page(org.id);
    await published(org.id, card.id, 1, {}, { reach: 100, clicks: 5, likes: 3, classification: "bubble", score: 0.9, scored_at: new Date() });
    await h.db.posts.create({ data: { id: "draft1", organization_id: org.id, state: "DRAFT", topic: "Idea" } });
    const board = (await b.get("/api/marketing/overview?days=14")).body;
    expect(board).toMatchObject({ pipeline: { DRAFT: 1, QUEUE: 0, PUBLISHED: 1, ERROR: 0 }, classes: { leading: 0, bubble: 1 }, top: [{ id: "post1", classification: "bubble", score: 0.9 }], ads: [], ads_running: 0 });
    expect(board.days).toHaveLength(14);
    expect(board.days.reduce((s: number, d: Row) => s + d.clicks, 0)).toBe(5);
    expect(board.activity.map((a: Row) => a.kind).sort()).toEqual(["post_draft", "post_published"]);
    expect(await h.app.get(MarketingNumbers).board("nobody")).toMatchObject({ activity: [], ads: [] });
  });
});
