import { mkdir, writeFile } from "fs/promises";
import { randomBytes } from "crypto";
import { join } from "path";
import sharp from "sharp";
import { encryptString } from "../src/common/crypto";
import type { LinkedInProvider } from "../src/integrations/linkedin.provider";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { Registry } from "../src/integrations/registry";
import { appUrl } from "../src/mail/mail.service";
import { uploadsDir } from "../src/media/media.service";
import { fake, Harness, startApp } from "./harness";

const from = new Date("2026-11-01T00:00:00Z");
const to = new Date("2026-11-03T00:00:00Z");

describe("LinkedIn, YouTube, Pinterest, Reddit, Bluesky and social sign-in", () => {
  let h: Harness;
  let store: IntegrationsService;
  const provider = (name: string) => h.app.get(Registry).get(name);

  beforeAll(async () => {
    Object.assign(process.env, {
      LINKEDIN_CLIENT_ID: "li", LINKEDIN_CLIENT_SECRET: "lis", LINKEDIN_PAGE_CLIENT_ID: "lp", LINKEDIN_PAGE_CLIENT_SECRET: "lps",
      GOOGLE_CLIENT_ID: "g", GOOGLE_CLIENT_SECRET: "gs", PINTEREST_APP_ID: "p", PINTEREST_APP_SECRET: "ps", REDDIT_CLIENT_ID: "r", REDDIT_CLIENT_SECRET: "rs",
    });
    h = await startApp();
    store = h.app.get(IntegrationsService);
    await mkdir(join(uploadsDir(), "media"), { recursive: true });
    for (const name of ["t.jpg", "t.mp4"]) await writeFile(join(uploadsDir(), "media", name), "bytes");
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const media = (name: string) => [{ url: appUrl(`/storage/media/${name}`) }];
  const post = (content: string, files: { url: string }[] = [], settings = {}) => ({ content, post_id: "1", media: files, settings });
  async function card(identifier: string, extra = {}) {
    const { org } = await h.account(`${identifier}@example.com`);
    return store.create(org.id, identifier, { name: "Maya", username: "maya", provider_identifier: "42", access_token: "tok", refresh_token: "ref", ...extra });
  }

  it("connects LinkedIn and posts an image, then a video once it is ready", async () => {
    const { b } = await h.signedIn();
    let ready = false;
    const calls = fake(({ path }) => {
      if (path.endsWith("/accessToken")) return { access_token: "tok", expires_in: 5000 };
      if (path.endsWith("/userinfo")) return { sub: "abc", name: "Maya", email: "m@example.com" };
      if (path.endsWith("/v2/assets")) {
        return { value: { asset: "urn:li:digitalmediaAsset:A1", uploadMechanism: { "com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest": { uploadUrl: "https://up.example/x" } } } };
      }
      if (path.endsWith("/v2/assets/A1")) return { recipes: [{ status: ready ? "AVAILABLE" : ((ready = true), "PROCESSING") }] };
      if (path.endsWith("/ugcPosts")) return { id: "urn:li:share:9" };
    });
    const start = await b.get("/integrations/connect/linkedin").expect(302);
    const state = new URL(start.headers.location).searchParams.get("state");
    await b.get(`/integrations/callback/linkedin?code=c&state=${state}`).expect(302);
    const [saved] = (await b.get("/api/integrations")).body;
    expect(saved).toMatchObject({ identifier: "linkedin", provider_identifier: "abc" });
    const connection = (await store.find(saved.id))!;
    const linkedin = provider("linkedin") as LinkedInProvider;
    Object.assign(linkedin, { pollMs: 1 });
    expect(await linkedin.publish(connection, post("Hi", media("t.jpg")))).toEqual({ id: "urn:li:share:9", url: "https://www.linkedin.com/feed/update/urn:li:share:9/" });
    await linkedin.publish(connection, post("Clip", [...media("t.jpg"), ...media("t.mp4")]));
    const shares = calls.filter((c) => c.path.endsWith("/ugcPosts")).map((c) => c.body.specificContent["com.linkedin.ugc.ShareContent"]);
    expect(shares.map((s) => [s.shareMediaCategory, s.media.length])).toEqual([["IMAGE", 1], ["VIDEO", 1]]);
  });

  it("keeps LinkedIn page numbers that answered when another report is used up", async () => {
    const connection = await card("linkedin_page_insights");
    const start = from.getTime();
    fake(({ path, query }) => {
      if (path.includes("/networkSizes/")) return { firstDegreeSize: 77 };
      if (path.endsWith("ShareStatistics")) return { status: 429, message: "DAY limit" };
      if (path.endsWith("/organizationPageStatistics")) return { elements: [{ timeRange: { start }, totalPageStatistics: { views: { allPageViews: { pageViews: 5 }, overviewPageViews: { pageViews: 5 } } } }] };
      if (path.endsWith("FollowerStatistics") && !query.has("timeIntervals.timeGranularityType")) {
        return { elements: [{ followerCountsByGeoCountry: [{ geo: "urn:li:geo:100", followerCounts: { organicFollowerCount: 3 } }] }] };
      }
      if (path.endsWith("/geo")) return { results: { 100: { defaultLocalizedName: { value: "Egypt" } } } };
      return { elements: [] };
    });
    const insights = (await provider("linkedin_page_insights").fetchPageInsights(connection, from, to))!;
    expect(insights.totals).toEqual({ followers: 77, profile_views: 5 });
    expect(insights).toMatchObject({ partial: true, unavailable: { reason: "throttled" } });
    expect(insights.breakdowns[0]).toEqual({ key: "followerCountsByGeoCountry", label: "Followers by country", type: "bar", rows: [{ label: "Egypt", value: 3 }] });
  });

  it("uploads a YouTube video and explains a used-up quota", async () => {
    const connection = await card("youtube");
    const calls = fake(({ path }) => (path.startsWith("up.example") ? { id: "vid" } : { headers: { location: "https://up.example/s" } }));
    expect(await provider("youtube").publish(connection, post("A <b>title\nmore", media("t.mp4")))).toEqual({ id: "vid", url: "https://youtu.be/vid" });
    expect(calls[0].body).toMatchObject({ snippet: { title: "A btitle" }, status: { privacyStatus: "public" } });
    fake(() => ({ status: 403, error: { errors: [{ reason: "quotaExceeded" }] } }));
    await expect(provider("youtube").publish(connection, post("x", media("t.mp4")))).rejects.toThrow("quota");
    await expect(provider("youtube").publish(connection, post("x"))).rejects.toThrow("requires a video");
  });

  it("reads YouTube analytics by day", async () => {
    const connection = await card("youtube_page_insights");
    const report = (names: string[], rows: unknown[][]) => ({ columnHeaders: names.map((name) => ({ name })), rows });
    fake(({ path, query }) => {
      if (path.endsWith("/channels")) return { items: [{ statistics: { subscriberCount: "12", viewCount: "900" } }] };
      if (path.endsWith("/videos")) return { items: [{ id: "v1", snippet: { title: "First" } }] };
      const dimension = query.get("dimensions");
      if (dimension === "day") return report(["day", "views", "likes", "comments", "shares", "subscribersGained", "subscribersLost"], [["2026-11-01", 10, 1, 1, 0, 3, 1], ["2026-11-02", 5, 0, 1, 0, 0, 0]]);
      if (dimension === "video") return report(["video", "views"], [["v1", 15]]);
      if (dimension === "country") return report(["country", "views"], [["EG", 15]]);
      return { status: 400 };
    });
    const insights = (await provider("youtube_page_insights").fetchPageInsights(connection, from, to))!;
    expect(insights.totals).toMatchObject({ followers: 12, impressions: 15, engagement: 3 });
    expect(insights.note).toContain("+2 subscribers");
    expect(insights.breakdowns.map((x) => x.key)).toEqual(["country", "top_videos"]);
  });

  it("posts to Pinterest and Reddit and reports a refused Reddit post", async () => {
    const pinterest = await card("pinterest");
    const reddit = await card("reddit");
    const calls = fake(({ path }) => (path.endsWith("/pins") ? { id: "7" } : { json: { errors: [["SUBREDDIT_NOEXIST", "that subreddit doesn't exist"]] } }));
    expect(await provider("pinterest").publish(pinterest, post("Pin", media("t.jpg"), { board_id: "b1" }))).toEqual({ id: "7", url: "https://pinterest.com/pin/7" });
    expect(calls[0].body.board_id).toBe("b1");
    await expect(provider("reddit").publish(reddit, post("Hi", [], { subreddit: "r/none" }))).rejects.toThrow("doesn't exist");
    expect(calls[1].body.sr).toBe("none");
  });

  it("connects Bluesky with an app password and never returns its tokens", async () => {
    const { b } = await h.signedIn();
    fake(({ path }) => (path.endsWith("createSession") ? { did: "did:1", handle: "maya.bsky.social", accessJwt: "a", refreshJwt: "r" } : { displayName: "Maya" }));
    const res = await b.post("/api/integrations/connect/bluesky", { handle: "maya.bsky.social", app_password: "x" }).expect(201);
    expect(res.body).toMatchObject({ identifier: "bluesky", name: "Maya" });
    expect(res.body).not.toHaveProperty("access_token");
    fake(() => ({ status: 401, message: "Invalid identifier or password" }));
    await b.post("/api/integrations/connect/bluesky", { handle: "maya", app_password: "x" }).expect(422);
  });

  it("posts to Bluesky with images that fit its limits, and refuses what it cannot carry", async () => {
    const bluesky = await card("bluesky");
    // Noise barely compresses, so this one is far over the limit.
    const noise = sharp(randomBytes(2400 * 1200 * 3), { raw: { width: 2400, height: 1200, channels: 3 } });
    await noise.jpeg({ quality: 100 }).toFile(join(uploadsDir(), "media", "noise.jpg"));
    const calls = fake(({ path }) => (path.endsWith("uploadBlob") ? { blob: { ref: "b1" } } : { uri: "at://did:1/app.bsky.feed.post/9" }));

    expect((await provider("bluesky").publish(bluesky, post("Hi", media("noise.jpg")))).url).toMatch(/\/post\/9$/);
    expect(calls[0]).toMatchObject({ path: "bsky.social/xrpc/com.atproto.repo.uploadBlob", type: "image/jpeg" });
    const sent = jest.mocked(global.fetch).mock.calls[0][1]!.body as Uint8Array;
    expect(sent.length).toBeLessThanOrEqual(1_000_000);
    const [image] = calls[1].body.record.embed.images;
    expect(image).toMatchObject({ image: { ref: "b1" }, alt: "" });
    expect(image.aspectRatio.width).toBe(image.aspectRatio.height * 2);

    await provider("bluesky").publish(bluesky, post("Text only"));
    expect(calls[2].body.record).not.toHaveProperty("embed");
    await expect(provider("bluesky").publish(bluesky, post("Hi", media("t.mp4")))).rejects.toThrow("images only");
    await expect(provider("bluesky").publish(bluesky, post("Hi", Array(5).fill(media("noise.jpg")[0])))).rejects.toThrow("up to 4");
    expect(calls).toHaveLength(3);
  });

  describe.each(["google", "facebook"])("sign-in with %s", (provider) => {
    beforeAll(() => { process.env.FACEBOOK_LOGIN_CLIENT_ID = "fb"; process.env.FACEBOOK_LOGIN_CLIENT_SECRET = "s"; });
    afterAll(() => { delete process.env.FACEBOOK_LOGIN_CLIENT_ID; delete process.env.FACEBOOK_LOGIN_CLIENT_SECRET; });

    async function signIn(email: string, verified = true) {
      const b = await h.browser();
      const start = await b.get(`/api/auth/social/${provider}`).expect(302);
      expect(new URL(start.headers.location).hostname).toBe(provider === "google" ? "accounts.google.com" : "www.facebook.com");
      const state = new URL(start.headers.location).searchParams.get("state");
      fake(({ path }) => (/token$/.test(path) ? { access_token: "t" } : { id: "9", sub: "9", name: "Maya", email, email_verified: verified }));
      const end = await b.get(`/api/auth/social/${provider}/callback?code=c&state=${state}`).expect(302);
      jest.restoreAllMocks();
      return { to: end.headers.location, props: (await b.get("/api/page-props")).body };
    }

    it("opens the account with the same address, or creates one with a workspace", async () => {
      const { user } = await h.account();
      expect(await signIn("User@example.com")).toMatchObject({ to: "/dashboard", props: { auth: { user: { id: user.id } } } });
      expect(await signIn("new@example.com")).toMatchObject({ to: "/onboarding", props: { organization: { name: "Maya's Workspace" } } });
      expect(await h.db.users.count()).toBe(2);
    });

    it("shows its button only when it has its keys", async () => {
      const b = await h.browser();
      expect((await b.get("/api/page-props")).body.social_logins).toContain(provider);
      const key = provider === "google" ? "GOOGLE_CLIENT_ID" : "FACEBOOK_LOGIN_CLIENT_ID";
      const id = process.env[key];
      delete process.env[key];
      try {
        expect((await b.get("/api/page-props")).body.social_logins).not.toContain(provider);
        expect((await b.get(`/api/auth/social/${provider}`).expect(302)).headers.location).toBe("/login");
      } finally {
        process.env[key] = id;
      }
    });

    it("survives a network that is down", async () => {
      const b = await h.browser();
      const start = await b.get(`/api/auth/social/${provider}`).expect(302);
      jest.spyOn(global, "fetch").mockRejectedValue(new Error("down"));
      const end = await b.get(`/api/auth/social/${provider}/callback?code=c&state=${new URL(start.headers.location).searchParams.get("state")}`).expect(302);
      jest.restoreAllMocks();
      expect(end.headers.location).toBe("/login");
    });

    it("proves an address nobody had confirmed yet", async () => {
      const { user } = await h.account();
      expect(user.email_verified_at).toBeNull();
      await signIn("user@example.com");
      expect((await h.db.users.findUniqueOrThrow({ where: { id: user.id } })).email_verified_at).not.toBeNull();
    });

    it("still asks for the second step", async () => {
      const { user } = await h.account();
      await h.db.users.update({ where: { id: user.id }, data: { two_factor_secret: encryptString("GEZDGNBVGY3TQOJQ"), two_factor_confirmed_at: new Date() } });
      expect(await signIn("user@example.com")).toMatchObject({ to: "/two-factor-challenge", props: { auth: { user: null }, two_factor: true } });
    });

    it("refuses an unverified address, a wrong state and a deleted account", async () => {
      const { user } = await h.account();
      expect(await signIn("user@example.com", false)).toMatchObject({ to: "/login", props: { auth: { user: null }, flash: { error: expect.stringContaining("did not share") } } });
      const b = await h.browser();
      await b.get(`/api/auth/social/${provider}`).expect(302);
      expect((await b.get(`/api/auth/social/${provider}/callback?code=c&state=wrong`).expect(302)).headers.location).toBe("/login");
      await h.db.users.update({ where: { id: user.id }, data: { deleted_at: new Date() } });
      expect((await signIn("user@example.com")).to).toBe("/login");
      await b.get("/api/auth/social/myspace").expect(404);
    });
  });
});
