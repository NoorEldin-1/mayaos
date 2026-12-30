import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { AiQuotaError } from "../src/ai/failures";
import { momentIn } from "../src/business/support";
import { BestHours } from "../src/marketing/content/hours.service";
import { carried, formatsOf, pillarsOf, share, slotsOf, topUp } from "../src/marketing/content/plan";
import { ContentPlans } from "../src/marketing/content/plans.service";
import { ContentWriter } from "../src/marketing/content/writer.service";
import type { Row } from "./catalog-kit";
import { books } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const env = { ...process.env };
const DAY = 86_400_000;
const days = (from: string, count: number, frequency: string) => slotsOf(new Date(`${from}T00:00:00Z`), count, frequency);
const tally = (names: string[]) => names.reduce<Record<string, number>>((all, n) => ({ ...all, [n]: (all[n] ?? 0) + 1 }), {});

describe("the calendar of a plan", () => {
  it("puts posts on the days of the week that belong to the rhythm", () => {
    // The first of January 2027 is a Friday.
    expect(days("2027-01-01", 7, "3x_week")).toEqual([{ day: "2027-01-01", week: 0 }, { day: "2027-01-04", week: 0 }, { day: "2027-01-06", week: 0 }]);
    expect(days("2027-01-01", 28, "3x_week")).toHaveLength(12);
    expect(days("2027-01-01", 28, "daily")).toHaveLength(28);
    expect(days("2027-01-01", 14, "2x_week").map((s) => s.day)).toEqual(["2027-01-01", "2027-01-05", "2027-01-08", "2027-01-12"]);
    expect(days("2027-01-01", 28, "weekly").map((s) => s.week)).toEqual([0, 1, 2, 3]);
  });

  it("gives an hour on the clocks of the workspace, also across a change of the clocks", () => {
    // Cairo moves an hour ahead on the last Friday of April.
    expect(momentIn("2027-04-29", "18:00", "Africa/Cairo").toISOString()).toBe("2027-04-29T16:00:00.000Z");
    expect(momentIn("2027-05-01", "18:00", "Africa/Cairo").toISOString()).toBe("2027-05-01T15:00:00.000Z");
    expect(momentIn("2027-01-04", "08:00", "America/New_York").toISOString()).toBe("2027-01-04T13:00:00.000Z");
  });

  it("shares the places by weight and does not repeat one three times in a row", () => {
    const items = [{ id: "a", weight: 0.5 }, { id: "b", weight: 0.3 }, { id: "c", weight: 0.2 }];
    const out = share(items, 10).map((i) => i.id);
    expect(tally(out)).toEqual({ a: 5, b: 3, c: 2 });
    out.forEach((id, i) => expect(id === out[i - 1] && id === out[i - 2]).toBe(false));
    expect(tally(share([{ id: "a", weight: 0 }, { id: "b", weight: 0 }], 4).map((i) => i.id))).toEqual({ a: 2, b: 2 });
    expect(share([{ id: "only", weight: 1 }], 3)).toHaveLength(3);
    expect(share([], 3)).toEqual([]);
  });

  it("reads pillars and formats in every shape the library has used", () => {
    expect(pillarsOf({ content_pillars: ["Trust", { id: "p", name: "Proof", frequency_weight: 0.6 }, { name: "Old", weight: 0.1 }, {}] })).toEqual([{ id: "Trust", name: "Trust", weight: 0.2 }, { id: "p", name: "Proof", weight: 0.6 }, { id: "Old", name: "Old", weight: 0.1 }]);
    expect(pillarsOf({ content_pillars: ["Trust", "Proof"] }, ["Proof"]).map((p) => p.id)).toEqual(["Proof"]);
    expect(topUp([{ id: "edu", name: "Education", weight: 1 }], "Fresh coffee")).toHaveLength(3);
    expect(formatsOf({ content_formats: [{ name: "Single Image", weight: 0.6 }, { name: "Carousel", weight: 0.4 }, { name: "Reel", weight: 0.9 }] })).toEqual([{ id: "single_image", weight: 0.6 }, { id: "carousel", weight: 0.4 }]);
    expect(formatsOf({})).toHaveLength(2);
    expect([carried("instagram", "carousel"), carried("x", "carousel"), carried("tiktok", "carousel"), carried("facebook", "single_image")]).toEqual(["carousel", "image", "image", "image"]);
  });
});

describe("content plans", () => {
  let h: Harness;
  let folder: string;
  let drawn: string;
  const { runner, off, told } = books(() => h);
  const { done, refused, act } = runner("marketing");
  beforeAll(async () => {
    h = await startApp();
    folder = mkdtempSync(join(tmpdir(), "maya-"));
    drawn = (await sharp({ create: { width: 200, height: 200, channels: 3, background: "#ffffff" } }).png().toBuffer()).toString("base64");
  });
  beforeEach(async () => {
    process.env = { ...env, OPENAI_API_KEY: "test", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", AI_IMAGE_FALLBACKS: "", UPLOADS_DIR: folder };
    await h.reset();
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = { ...env }; });
  afterAll(async () => { await h.app.close(); rmSync(folder, { recursive: true, force: true }); });

  const card = (organization_id: string, identifier = "facebook", extra: object = {}) => h.db.integrations.create({ data: { id: randomUUID(), organization_id, identifier, name: identifier, username: identifier, provider_identifier: `${organization_id}-${identifier}`, ...extra } });
  const library = (organization_id: string, extra: object = {}) => h.db.workspace_prompts.create({
    data: {
      organization_id, version: 1, brand_voice_block: "Warm, expert, concise.", system_marketing: "You are the brand social marketer.", forbidden_topics: ["politics"], cta_library: ["Shop now", "Learn more"], image_base_style: "photorealistic",
      content_pillars: [{ id: "edu", name: "Education", frequency_weight: 0.4 }, { id: "bts", name: "Behind the Scenes", frequency_weight: 0.3 }, { id: "stories", name: "Customer Stories", frequency_weight: 0.3 }],
      content_formats: [{ id: "img", name: "Single Image", weight: 0.7 }, { id: "car", name: "Carousel", weight: 0.3 }], visual_styles: [{ id: "warm", name: "Warm light", color_palette: "amber" }], ...extra,
    },
  });
  /** Someone with a library and an Instagram account. */
  const ready = async (role?: string) => {
    const who = await h.signedIn("owner@example.com", role as never);
    await card(who.org.id, "instagram");
    await library(who.org.id);
    return who;
  };
  const idea = (n: number, more: object = {}) => ({ post_index: n, sub_topic: `Idea ${n}`, pillar: "Education", format: "single_image", hook_angle: "insight", ...more });
  const copy = { caption: "Filled caption", hashtags: ["a", "b"], cta: "Learn more", variation2: "v2", variation3: "v3" };
  const slides = [1, 2].map((n) => ({ slide_number: n, title: `T${n}`, key_message: `K${n}`, image_prompt: `P${n}` }));
  /** Answers each kind of question in its own way; `caption` may look at the question, null means no answer. */
  const ai = (plan: unknown = { posts: [idea(1), idea(2), idea(3)] }, { caption = () => copy }: { caption?: (user: string) => unknown } = {}) => fake(({ path, body }) => {
    if (path.includes("images")) return { data: [{ b64_json: drawn }] };
    const [system, user] = body.messages.map((m: Row) => m.content) as [string, string];
    const content = system.includes("TASK: generate_content_plan") || system.includes("TASK: generate_plan ---") ? plan : system.includes("TASK: generate_carousel") ? { caption: "Carousel caption", hashtags: ["brand"], slides } : caption(user);
    return content === null ? { status: 500, error: { message: "down" } } : { model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 40, completion_tokens: 20 } };
  });
  const brief = { campaign_name: "Q3 Skin Push", topic: "Launching a sensitive-skin skincare line", objective: "brand_awareness", frequency: "3x_week", duration: "1_week", platforms: ["instagram"] };
  const work = (id: string, scope: object = { scope: "all" }) => h.app.get(ContentPlans).run(id, scope as never);
  const planOf = (id: string) => h.db.marketing_plans.findUniqueOrThrow({ where: { id } });
  const postsOf = (plan_id: string) => h.db.posts.findMany({ where: { plan_id }, orderBy: { published_at: "asc" } });

  describe("in one go", () => {
    it("writes the plan down, then makes every post with its words and picture on one row", async () => {
      const { b } = await ready();
      const calls = ai({ posts: [idea(1, { sub_topic: "Why ingredients matter" }), idea(2, { sub_topic: "A day in our lab", pillar: "Behind the Scenes", format: "carousel", hook_angle: "curiosity" }), idea(3, { sub_topic: "Real results", pillar: "Customer Stories", hook_angle: "social_proof" })] });
      const started = await done(b, "generate_content_plan", { ...brief, tone: "Bold", visual_style: "warm" });
      expect(started).toMatchObject({ status: "ok", plan_status: "generating", total_posts: 3, platforms: ["instagram"], library_thin: false });
      expect(calls).toHaveLength(0);
      expect(await h.db.posts.count()).toBe(0);
      expect((await done(b, "get_plan", { plan_id: started.plan_id })).plan).toMatchObject({ status: "generating", generated_count: 0, posts_target: 3 });
      await refused(b, "generate_content_plan", brief, "PLAN_BUSY");
      await work(started.plan_id);
      const { plan, posts } = await done(b, "get_plan", { plan_id: started.plan_id });
      expect(plan).toMatchObject({ status: "ready", posts_target: 3, generated_count: 3, objective: "AWARENESS", tone: "Bold", error: null });
      expect(await h.db.posts.count()).toBe(3);
      expect(posts.every((p: Row) => p.state === "DRAFT" && p.published_at && p.generated && p.integration_id)).toBe(true);
      expect(tally(posts.map((p: Row) => p.post_type))).toEqual({ image: 2, carousel: 1 });
      const carousel = posts.find((p: Row) => p.post_type === "carousel");
      expect(carousel).toMatchObject({ topic: "A day in our lab", pillar_id: "bts", content: "Carousel caption" });
      expect([carousel.slides, carousel.image].map((x) => x.length)).toEqual([2, 2]);
      expect(posts.find((p: Row) => p.topic === "Why ingredients matter")).toMatchObject({ content: "Filled caption", hashtags: ["a", "b"], pillar_id: "edu" });
      // Every picture is asked for square, and what was chosen for the plan really reaches the AI.
      const pictures = calls.filter((c) => c.path.includes("images"));
      expect(pictures).toHaveLength(4);
      expect(pictures.every((c) => c.body.size === "1024x1024")).toBe(true);
      expect(JSON.stringify(calls.map((c) => c.body))).toContain("amber");
      const [planner, ...rest] = calls.filter((c) => c.path.includes("chat"));
      expect(planner.body.messages[0].content).toContain("NEVER write about: politics");
      expect(rest.some((c) => JSON.stringify(c.body).includes("TONE OF THIS POST: Bold"))).toBe(true);
      expect(await told("content_ready")).toBe(1);
      // Working on it once more asks for nothing.
      const before = calls.length;
      expect(await done(b, "generate_plan_content", { plan_id: started.plan_id })).toMatchObject({ queued: 0, total_generated: 3 });
      expect(calls).toHaveLength(before);
    });

    it("needs a library of the brand, and fills up one that is thin", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id, "instagram");
      await refused(b, "generate_content_plan", brief, "ONBOARDING_INCOMPLETE");
      expect(await h.db.marketing_plans.count()).toBe(0);
      const { b: other, org: thin } = await h.signedIn("thin@example.com");
      await card(thin.id, "instagram");
      await library(thin.id, { content_pillars: [{ id: "edu", name: "Education", frequency_weight: 1 }] });
      ai();
      const made = await done(other, "generate_content_plan", brief);
      expect(made.library_thin).toBe(true);
      expect((await planOf(made.plan_id)).pillar_ids).toHaveLength(3);
    });

    it("makes up a name and a theme when only the rhythm is given", async () => {
      const { b } = await ready();
      const made = await done(b, "generate_content_plan", { frequency: "weekly", duration: "1_week" });
      const plan = await planOf(made.plan_id);
      expect(plan.name).toBeTruthy();
      expect(plan.topic.length).toBeGreaterThanOrEqual(10);
    });

    it("refuses a brief that is not whole", async () => {
      const { b } = await ready();
      for (const wrong of [{ campaign_name: "ab" }, { campaign_name: "x".repeat(81) }, { topic: "too short" }, { objective: "nonsense" }, { frequency: "hourly" }, { frequency: "constructor" }, { duration: "3_months" }, { duration: null }]) await refused(b, "generate_content_plan", { ...brief, ...wrong }, "INVALID_FIELDS");
      expect(await h.db.marketing_plans.count()).toBe(0);
    });

    it("only makes posts for channels that are connected, in turn", async () => {
      const { b, org } = await ready();
      await card(org.id, "linkedin", { disabled: true });
      expect((await done(b, "generate_content_plan", { ...brief, platforms: ["linkedin"] })).platforms).toEqual(["instagram"]);
      await h.db.marketing_plans.deleteMany();
      await card(org.id, "facebook");
      ai({ posts: [1, 2, 3, 4].map((n) => idea(n)) });
      const made = await done(b, "generate_content_plan", { frequency: "daily", duration: "1_week" });
      expect([...made.platforms].sort()).toEqual(["facebook", "instagram"]);
      await work(made.plan_id);
      const posts = await postsOf(made.plan_id);
      expect(posts).toHaveLength(7);
      expect(Object.values(tally(posts.map((p) => p.platform!))).sort()).toEqual([3, 4]);
      await h.db.integrations.deleteMany();
      await refused(b, "generate_content_plan", brief, "NO_CONNECTED_PLATFORMS");
    });

    it("turns a carousel into a picture where a channel cannot carry one", async () => {
      const { b, org } = await h.signedIn();
      await card(org.id, "twitter");
      await library(org.id);
      ai({ posts: [1, 2, 3].map((n) => idea(n, { format: "carousel" })) });
      const made = await done(b, "generate_content_plan", { ...brief, platforms: ["x"] });
      await work(made.plan_id);
      expect((await postsOf(made.plan_id)).map((p) => [p.platform, p.post_type])).toEqual(Array(3).fill(["x", "image"]));
    });

    it("spreads the pillars by weight when the AI plans nothing", async () => {
      const { b } = await ready();
      ai(null);
      const made = await done(b, "generate_content_plan", { ...brief, frequency: "daily", duration: "4_weeks" });
      await work(made.plan_id);
      const share = tally((await postsOf(made.plan_id)).map((p) => p.pillar_id!));
      expect(share.edu).toBeGreaterThanOrEqual(10);
      expect(share.edu + share.bts + share.stories).toBe(28);
      expect((await planOf(made.plan_id)).status).toBe("ready");
    });

    it("keeps one post that failed as one row that says why, and finishes it later", async () => {
      const { b } = await ready();
      ai({ posts: [idea(1), idea(2, { sub_topic: "Broken" }), idea(3)] }, { caption: (user) => (user.includes("TOPIC: Broken") ? null : copy) });
      const made = await done(b, "generate_content_plan", brief);
      await work(made.plan_id);
      const { plan, posts } = await done(b, "get_plan", { plan_id: made.plan_id });
      expect(plan).toMatchObject({ status: "partial", generated_count: 2, posts_target: 3 });
      expect(plan.error).toBeTruthy();
      expect(posts).toHaveLength(3);
      const broken = posts.find((p: Row) => p.topic === "Broken");
      expect(broken).toMatchObject({ content: null, generated: false, problem: expect.any(String) });
      expect(broken.image).toHaveLength(1);
      const calls = ai();
      expect(await done(b, "generate_plan_content", { plan_id: made.plan_id, scope: "post", post_id: broken.id })).toMatchObject({ status: "processing", queued: 1, target: 3 });
      await work(made.plan_id, { scope: "post", post_id: broken.id });
      expect((await done(b, "get_plan", { plan_id: made.plan_id })).plan).toMatchObject({ status: "ready", generated_count: 3, error: null });
      // The picture was there already.
      expect(calls.filter((c) => c.path.includes("images"))).toHaveLength(0);
    });

    it("tries again when a forbidden word was used, and never keeps one", async () => {
      const { b } = await ready();
      let turn = 0;
      ai(undefined, { caption: () => (turn++ ? copy : { ...copy, caption: "A hot take on politics" }) });
      const made = await done(b, "generate_content_plan", { ...brief, frequency: "weekly" });
      await work(made.plan_id);
      expect((await postsOf(made.plan_id))[0]).toMatchObject({ content: "Filled caption" });
      ai(undefined, { caption: () => ({ ...copy, caption: "Politics again" }) });
      const second = await done(b, "generate_content_plan", { ...brief, frequency: "weekly" });
      await work(second.plan_id);
      expect((await postsOf(second.plan_id))[0].content).toBeNull();
      expect(await planOf(second.plan_id)).toMatchObject({ status: "failed", error: "FORBIDDEN_TERM" });
    });

    it("stops asking when the AI money has run out, and keeps the calendar", async () => {
      const { b } = await ready();
      ai();
      const writer = h.app.get(ContentWriter);
      const real = writer.copy.bind(writer);
      let turn = 0;
      const spy = jest.spyOn(writer, "copy").mockImplementation(async (...args) => {
        if (turn++) throw new AiQuotaError("tenant_budget", "No more");
        return real(...args);
      });
      const made = await done(b, "generate_content_plan", brief);
      await work(made.plan_id);
      expect(spy).toHaveBeenCalledTimes(2);
      const { plan, posts } = await done(b, "get_plan", { plan_id: made.plan_id });
      expect(plan).toMatchObject({ status: "partial", error: "quota_reached", generated_count: 1 });
      expect(posts.filter((p: Row) => p.problem === "quota_reached")).toHaveLength(2);
    });

    it("schedules by itself only when a person asked for it and everything is ready", async () => {
      const { b } = await ready();
      ai();
      const made = await done(b, "generate_content_plan", { ...brief, schedule: true });
      await work(made.plan_id);
      expect((await planOf(made.plan_id)).status).toBe("scheduled");
      expect((await postsOf(made.plan_id)).every((p) => p.state === "QUEUE")).toBe(true);
      ai({ posts: [idea(1), idea(2, { sub_topic: "Broken" }), idea(3)] }, { caption: (user) => (user.includes("TOPIC: Broken") ? null : copy) });
      const half = await done(b, "generate_content_plan", { ...brief, schedule: true });
      await work(half.plan_id);
      expect((await planOf(half.plan_id)).status).toBe("partial");
      expect((await postsOf(half.plan_id)).every((p) => p.state === "DRAFT")).toBe(true);
    });

    it("says so when the worker died, and can be started again after an hour", async () => {
      const { b } = await ready();
      const made = await done(b, "generate_content_plan", brief);
      await h.db.$executeRaw`UPDATE marketing_plans SET updated_at = now() - interval '2 hours'`;
      ai();
      const next = await done(b, "generate_content_plan", brief);
      await h.app.get(ContentPlans).lost(made.plan_id);
      expect(await planOf(made.plan_id)).toMatchObject({ status: "failed", error: "generation_error" });
      expect(await told("content_failed")).toBe(1);
      await work(next.plan_id);
      await h.app.get(ContentPlans).lost(next.plan_id);
      expect((await planOf(next.plan_id)).status).toBe("ready");
    });
  });

  describe("in two steps", () => {
    const outline = { name: "Ramadan", topic: "Evenings at home", objective: "AWARENESS", platforms: ["instagram"], frequency: "3x_week", duration_days: 14 };

    it("lays out dated titles first, without words or pictures", async () => {
      const { b } = await ready();
      const calls = ai({ ideas: [{ title: "First evening", hook: "Lights on", post_type: "carousel" }, { title: "Second", hook: "", post_type: "nonsense" }] });
      const made = await done(b, "generate_plan", outline);
      expect(made).toMatchObject({ status: "ok", posts_target: 6, weeks: 2, ai_failure: false });
      expect(calls).toHaveLength(1);
      const { plan, posts } = await done(b, "get_plan", { plan_id: made.plan_id });
      expect(plan).toMatchObject({ status: "draft", generated_count: 0, posts_target: 6 });
      expect(posts).toHaveLength(6);
      expect(posts[0]).toMatchObject({ topic: "First evening", post_type: "carousel", content: null, state: "DRAFT", week_index: 0, generated: false });
      expect(posts[1]).toMatchObject({ topic: "Second", post_type: "post" });
      expect(posts[2].topic).toContain("Evenings at home");
      expect(posts.every((p: Row) => Date.parse(p.published_at) > Date.now() && [1, 3, 5].includes(new Date(p.published_at).getUTCDay()))).toBe(true);
    });

    it("lays the days out also without an answer from the AI", async () => {
      const { b } = await ready();
      ai(null);
      const made = await done(b, "generate_plan", outline);
      expect(made).toMatchObject({ posts_target: 6, ai_failure: true, ai_error: expect.any(String) });
      expect(await postsOf(made.plan_id)).toHaveLength(6);
    });

    it("wants a name, a theme and a channel that is connected", async () => {
      const { b, org } = await ready();
      await refused(b, "generate_plan", { ...outline, name: " " }, "MISSING_FIELDS");
      await refused(b, "generate_plan", { ...outline, topic: null }, "MISSING_FIELDS");
      expect((await refused(b, "generate_plan", { ...outline, platforms: ["linkedin"] }, "PLATFORM_MISMATCH")).active_channels).toEqual(["instagram"]);
      await h.db.integrations.deleteMany({ where: { organization_id: org.id } });
      await refused(b, "generate_plan", outline, "NO_CONNECTED_PLATFORMS");
    });

    it("fills one week, and then the rest", async () => {
      const { b } = await ready();
      ai({ ideas: [] });
      const { plan_id } = await done(b, "generate_plan", outline);
      const first = (await postsOf(plan_id)).filter((p) => p.week_index === 0).length;
      expect(await done(b, "generate_plan_content", { plan_id, scope: "week", week_index: 0 })).toMatchObject({ status: "processing", queued: first, total_generated: 0 });
      await refused(b, "generate_plan_content", { plan_id }, "PLAN_BUSY");
      await refused(b, "schedule_plan", { plan_id }, "PLAN_BUSY");
      await work(plan_id, { scope: "week", week_index: 0 });
      const posts = await postsOf(plan_id);
      expect(posts.filter((p) => p.content).every((p) => p.week_index === 0 && Array.isArray(p.image))).toBe(true);
      expect(posts.filter((p) => p.content)).toHaveLength(first);
      expect((await planOf(plan_id)).status).toBe("partial");
      expect((await done(b, "generate_plan_content", { plan_id })).queued).toBe(6 - first);
      await work(plan_id);
      expect((await planOf(plan_id)).status).toBe("ready");
    });
  });

  describe("scheduling and deleting", () => {
    const plan = (organization_id: string, extra: object = {}) => h.db.marketing_plans.create({ data: { organization_id, name: "Plan", topic: "A theme for it", objective: "AWARENESS", platforms: ["instagram"], frequency: "weekly", duration_days: 7, pillar_ids: [], brief: { goal: "awareness", pillars: [], schedule: false, before: null }, status: "ready", starts_on: new Date("2027-01-01"), posts_target: 1, ...extra } });
    const add = (organization_id: string, plan_id: string, extra: object = {}) => h.db.posts.create({ data: { id: randomUUID(), organization_id, plan_id, state: "DRAFT", platform: "instagram", post_type: "image", topic: "T", content: "Words", image: [{ url: "https://img.test/x.png" }], published_at: new Date(Date.now() + 3 * DAY), ...extra } });

    it("schedules only posts with words and a picture", async () => {
      const { b, org } = await ready();
      const { id } = await plan(org.id);
      const whole = await add(org.id, id);
      const half = [await add(org.id, id, { image: undefined }), await add(org.id, id, { content: null }), await add(org.id, id, { image: [] })];
      const late = await add(org.id, id, { published_at: new Date(Date.now() - DAY) });
      const elsewhere = await add(org.id, id, { platform: "linkedin" });
      const found = await done(b, "get_plan", { plan_id: id });
      expect(found.plan).toMatchObject({ generated_count: 3, posts_target: 6 });
      expect(await done(b, "schedule_plan", { plan_id: id })).toMatchObject({ scheduled: 1, past: 1, not_connected: 1 });
      expect(await h.db.posts.findUniqueOrThrow({ where: { id: whole.id } })).toMatchObject({ state: "QUEUE", integration_id: expect.any(String) });
      expect(await h.db.posts.count({ where: { id: { in: [...half, late, elsewhere].map((p) => p.id) }, state: "DRAFT" } })).toBe(5);
      expect((await planOf(id)).status).toBe("scheduled");
      expect((await refused(b, "schedule_plan", { plan_id: id }, "PLAN_DATES_PASSED")).past).toBe(1);
      const empty = await plan(org.id);
      await add(org.id, empty.id, { content: null });
      await refused(b, "schedule_plan", { plan_id: empty.id }, "NO_CONTENT_YET");
      const lost = await plan(org.id);
      await add(org.id, lost.id, { platform: "linkedin" });
      await refused(b, "schedule_plan", { plan_id: lost.id }, "MISSING_EXTERNAL_CREDS");
    });

    it("deletes the drafts with their plan and leaves what is planned or live", async () => {
      const { b, org } = await ready();
      const { id } = await plan(org.id);
      const [draft, queued, live] = [await add(org.id, id), await add(org.id, id, { state: "QUEUE" }), await add(org.id, id, { state: "PUBLISHED" })];
      await done(b, "delete_plan", { plan_id: id });
      await refused(b, "get_plan", { plan_id: id }, "PLAN_NOT_FOUND");
      expect((await h.db.posts.findMany({ orderBy: { state: "asc" } })).map((p) => [p.id, p.plan_id]).sort()).toEqual([[queued.id, null], [live.id, null]].sort());
      expect(await h.db.posts.count({ where: { id: draft.id, deleted_at: { not: null } } })).toBe(1);
    });

    it("keeps plans inside their workspace, and out of the hands of those who may not", async () => {
      const { b, org } = await ready();
      const { id } = await plan(org.id);
      expect((await done(b, "list_plans")).plans).toMatchObject([{ id, name: "Plan", generated_count: 0 }]);
      const { b: other } = await h.signedIn("other@example.com");
      expect((await done(other, "list_plans")).plans).toEqual([]);
      for (const action of ["get_plan", "delete_plan", "schedule_plan", "generate_plan_content"]) await refused(other, action, { plan_id: id }, "PLAN_NOT_FOUND");
      await off(org.id, "marketing");
      expect((await act(b, "generate_content_plan", brief)).status).toBe(403);
    });

    it("shows the planning screen what it needs", async () => {
      const { b, org } = await ready("USER");
      const { id } = await plan(org.id);
      await add(org.id, id);
      await add(org.id, id, { state: "PUBLISHED", published_at: new Date(Date.now() - DAY) });
      await add(org.id, id, { published_at: new Date(Date.now() + 45 * DAY) });
      const { body } = await b.get("/api/marketing/planning").expect(200);
      expect(body).toMatchObject({ connected: ["instagram"], has_library: true, ai_ready: true, published_week: 1, pipeline: { draft: 2, queue: 0, published: 1, error: 0 }, types: [{ type: "image", count: 3 }], plans: [{ id }], soon: [{ title: "T", platform: "instagram", ready: true }] });
      expect(body.library.pillars.map((p: Row) => [p.name, p.weight])).toEqual([["Education", 0.4], ["Behind the Scenes", 0.3], ["Customer Stories", 0.3]]);
      expect(body.library.ctas.map((c: Row) => c.text)).toEqual(["Shop now", "Learn more"]);
      expect(body.today).toMatch(/^\d{4}-\d\d-\d\d$/);
    });
  });

  it("publishes at the hours that did well, on the clocks of the workspace", async () => {
    const { org } = await h.signedIn();
    await h.db.business_settings.upsert({ where: { organization_id: org.id }, create: { organization_id: org.id, timezone: "Asia/Tokyo" }, update: { timezone: "Asia/Tokyo" } });
    const hours = h.app.get(BestHours);
    expect(await hours.of(org.id, ["instagram", "threads"])).toEqual({ instagram: [8, 12, 18], threads: [9, 13, 18] });
    const base = new Date(Date.now() - 10 * DAY); base.setUTCHours(1, 30, 0, 0);
    const live = (hour: number, classification: string, extra: object = {}) => h.db.posts.create({ data: { id: randomUUID(), organization_id: org.id, state: "PUBLISHED", platform: "instagram", published_at: new Date(base.getTime() + hour * 3_600_000), metric: { create: { classification } }, ...extra } });
    for (const _ of [1, 2, 3]) await live(0, "leading");
    await live(5, "promising");
    for (const _ of [1, 2, 3, 4]) await live(9, "weak");
    await live(9, "leading", { published_at: new Date(Date.now() - 70 * DAY) });
    expect((await hours.of(org.id, ["instagram"])).instagram).toEqual([8, 12, 18]);
    await live(5, "promising");
    // Half past one in Greenwich is half past ten in Tokyo.
    expect((await hours.of(org.id, ["instagram"])).instagram).toEqual([10, 15]);
  });
});
