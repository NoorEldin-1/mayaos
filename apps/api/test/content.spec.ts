import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { AiQuotaError } from "../src/ai/failures";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { ContentJobs } from "../src/marketing/content/jobs.service";
import { ContentWriter } from "../src/marketing/content/writer.service";
import { localFile, MediaService } from "../src/media/media.service";
import type { Browser, Row } from "./catalog-kit";
import { books } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

const env = { ...process.env };
const DAY = 86_400_000;
const picture = (width = 100, height = 100, background = "#ffffff") => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();

describe("making content", () => {
  let h: Harness;
  let folder: string;
  let drawn: string;
  const { runner, off } = books(() => h);
  const { act, done, refused } = runner("marketing");
  beforeAll(async () => {
    h = await startApp();
    folder = mkdtempSync(join(tmpdir(), "maya-"));
    drawn = (await picture(200, 200)).toString("base64");
  });
  beforeEach(async () => {
    process.env = { ...env, OPENAI_API_KEY: "test", AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", AI_IMAGE_FALLBACKS: "", UPLOADS_DIR: folder };
    await h.reset();
  });
  afterEach(() => { jest.restoreAllMocks(); process.env = { ...env }; });
  afterAll(async () => { await h.app.close(); rmSync(folder, { recursive: true, force: true }); });

  const card = (organization_id: string, identifier = "facebook", extra: object = {}) => h.db.integrations.create({ data: { id: randomUUID(), organization_id, identifier, name: identifier, username: identifier, provider_identifier: `${organization_id}-${identifier}`, ...extra } });
  /** Joined through the real service, so that its keys are kept the way the publisher reads them. */
  const connect = (org: string, identifier: "facebook" | "instagram") =>
    h.app.get(IntegrationsService).create(org, identifier, { name: identifier, provider_identifier: `${identifier}-1`, access_token: "tok", additional_settings: identifier === "facebook" ? { pages: [{ id: "page1", name: "Page", access_token: "page-token" }], selected_page_id: "page1" } : {} } as never);
  const text = { caption: "Meet our new chair", hashtags: ["#chairs", "oak"], cta: "Order now", variation2: "Second way", variation3: "Third way" };
  const words = (content: unknown) => ({ model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 20, completion_tokens: 10 } });
  /** What the AI writes, and whether it draws. A function sees the instructions first. */
  const ai = (answer: unknown = text, draws = true) => fake(({ path, body }) => {
    if (path.includes("images")) return draws ? { data: [{ b64_json: drawn }] } : { status: 500, error: { message: "down" } };
    const content = typeof answer === "function" ? answer(body.messages[0].content, body.messages[1].content) : answer;
    return content === null ? { status: 500, error: { message: "down" } } : words(content);
  });
  const library = (organization_id: string, extra: object = {}) => h.db.workspace_prompts.create({
    data: {
      organization_id, version: 3, system_marketing: "DISTINCTIVE PERSONA of a telecom academy.", brand_voice_block: "Confident, technical.", languages: ["ar"],
      content_pillars: [{ id: "p1", name: "Technical Deep Dives", tone: "Expert" }], cta_library: [{ id: "cta1", text: "Enroll now", emotion: "urgency", platform: ["instagram"] }],
      brand_hashtag_taxonomy: [{ hashtag: "#Telecom5G", reach_potential: "high", best_for_pillars: ["p1"] }], image_base_style: "Clean technical studio photography", image_negative_prompt: "logos, watermarks",
      visual_styles: [{ id: "vs1", name: "TechStudio", color_palette: "cool blue", best_for_pillars: ["p1"] }], image_templates: { instagram: { composition: "centered subject" } }, ...extra,
    },
  });
  const work = async (started: Row) => { await h.app.get(ContentJobs).run(started.job_id); };
  const status = async (b: Browser, id: string): Promise<Row> => (await b.get(`/api/marketing/jobs/${id}`).expect(200)).body;
  const post = (id: string) => h.db.posts.findUniqueOrThrow({ where: { id } });
  const file = async (org: string, name = "photo.png", bytes?: Buffer) => h.app.get(MediaService).store(org, name, bytes ?? (await picture()));
  const video = (organization_id: string) => h.db.media.create({ data: { organization_id, path: "media/clip.mp4", name: "clip.mp4", ext: "mp4", size: 5 } });

  describe("the words", () => {
    it("writes a caption with two other versions and keeps it as a draft", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const facebook = await card(org.id);
      ai();
      const made = await done(b, "generate_content", { platform: "facebook", topic: "A new chair", goal: "engagement" });
      expect(made).toMatchObject({ platform: "facebook", caption: text.caption, hashtags: ["chairs", "oak"], cta: "Order now", variation2: "Second way", variation3: "Third way", ai_failure: false, prompt_source: "universal_default" });
      expect(await post(made.post_id)).toMatchObject({ organization_id: org.id, state: "DRAFT", platform: "facebook", post_type: "post", integration_id: facebook.id, content: text.caption, topic: "A new chair", hashtags: ["chairs", "oak"], variations: ["Second way", "Third way"], prompt_id: "mkt_content_facebook_engagement_v1" });
      const shown = await done(b, "generate_content", { platform: "myspace", topic: "Only to look at", persist: false });
      expect(shown).toMatchObject({ platform: "instagram", post_id: null, caption: text.caption });
      expect(await h.db.posts.count()).toBe(1);
    });

    it("gives the AI who the brand is and what this post is about, and keeps where the text came from", async () => {
      const { b, org } = await h.signedIn();
      await library(org.id);
      const calls = ai();
      const made = await done(b, "generate_content", { topic: "A 5G topic", pillar_id: "p1", hook_angle: "before and after" });
      const [system, user] = calls.find((c) => c.path.includes("chat/completions"))!.body.messages.map((m: Row) => m.content);
      for (const part of ["DISTINCTIVE PERSONA", "Confident, technical", "LANGUAGE: Write ALL output in ar", "NEVER invent statistics"]) expect(system).toContain(part);
      for (const part of ["PILLAR: Technical Deep Dives", "Telecom5G", "Enroll now", "ANGLE: before and after"]) expect(user).toContain(part);
      expect(made).toMatchObject({ prompt_source: "active_tenant", prompt_version: 3, cta_id: "cta1" });
      expect(await post(made.post_id)).toMatchObject({ prompt_version: 3, pillar_id: "p1", lineage: { library_version: 3, cta_id: "cta1", caption_prompt: "mkt_caption_instagram_v1", template_matched: false, hashtag_fallback: false, regenerated: false, limit_applied: 2200 } });
    });

    it("wants a topic, and says so when the AI gave nothing", async () => {
      const { b, org } = await h.signedIn();
      await refused(b, "generate_content", { platform: "facebook", topic: "  " }, "MISSING_TOPIC");
      ai(null);
      expect(await done(b, "generate_content", { topic: "A chair" })).toMatchObject({ caption: null, post_id: null, ai_failure: true, ai_error: expect.any(String) });
      expect(await h.db.posts.count({ where: { organization_id: org.id } })).toBe(0);
      await off(org.id, "marketing");
      await refused(b, "generate_content", { topic: "A chair" }, "module_disabled");
      expect((await act(b, "no_such_action")).status).toBe(404);
    });

    it("tries once more when a forbidden word was used, and then gives nothing at all", async () => {
      const { b, org } = await h.signedIn();
      await library(org.id, { forbidden_topics: ["politics"] });
      let turn = 0;
      ai(() => (turn++ ? { ...text, variation2: "More Politics", caption: "A clean caption" } : { ...text, caption: "A hot take on politics today" }));
      const made = await done(b, "generate_content", { topic: "Topic" });
      expect(made).toMatchObject({ caption: "A clean caption", variation2: null, variation3: "Third way" });
      expect((await post(made.post_id)).lineage).toMatchObject({ regenerated: true });
      ai({ ...text, caption: "Politics again" });
      expect((await refused(b, "generate_content", { topic: "Topic" }, "FORBIDDEN_TERM")).term).toBe("politics");
      expect(await h.db.posts.count()).toBe(1);
    });

    it("lends the instructions of the best post only to posts of the same kind", async () => {
      const { b, org } = await h.signedIn();
      const { org: other } = await h.account("other@example.com");
      ai();
      const best = (organization_id: string, prompt_id: string, score: number) => h.db.posts.create({ data: { id: randomUUID(), organization_id, state: "PUBLISHED", prompt_id, prompt_version: 7, metric: { create: { classification: "leading", score } } } });
      await best(org.id, "mkt_content_facebook_engagement_v7", 90);
      await best(other.id, "mkt_content_linkedin_engagement_v7", 95);
      expect(await done(b, "generate_content", { platform: "facebook", topic: "T", goal: "engagement" })).toMatchObject({ prompt_source: "best_performing", prompt_id: "mkt_content_facebook_engagement_v7", prompt_version: 7 });
      for (const other of [{ platform: "linkedin", goal: "engagement" }, { platform: "facebook", goal: "sales" }]) expect((await done(b, "generate_content", { topic: "T", ...other })).prompt_source).toBe("universal_default");
    });
  });

  describe("pictures, carousels and batches", () => {
    it("draws a square picture with the logo, in the brand's own style", async () => {
      const { b, org } = await h.signedIn();
      await library(org.id);
      const logo = h.app.get(MediaService).url(await h.app.get(MediaService).storeLogo(org.id, await picture(50, 50, "#0000ff")));
      await done(b, "save_branding", { logo_path: logo });
      const calls = ai();
      const started = await done(b, "generate_image", { platform: "instagram", topic: "A 5G tower", pillar_id: "p1" });
      expect(started).toMatchObject({ status: "processing", kind: "image" });
      expect(await status(b, started.job_id)).toMatchObject({ status: "processing", posts: [] });
      await work(started);
      const { posts, ...job } = await status(b, started.job_id);
      expect(job).toMatchObject({ status: "completed", produced: 1, failed: 0 });
      expect(job).not.toHaveProperty("input");
      expect(posts).toMatchObject([{ post_type: "image", topic: "A 5G tower", lineage: { aspect_ratio: "1:1", visual_style_id: "vs1", style_fallback: false, image_template_matched: true, logo_applied: true } }]);
      const asked = calls.find((c) => c.path.includes("images"))!.body;
      expect(asked.size).toBe("1024x1024");
      for (const part of ["depicting A 5G tower", "Palette: cool blue", "Square 1:1"]) expect(asked.prompt).toContain(part);
      const { data, info } = await sharp(localFile(posts[0].image[0].url)!).raw().toBuffer({ resolveWithObject: true });
      expect(data[(20 * info.width + 20) * info.channels]).toBeLessThan(60);
      expect(data[(190 * info.width + 190) * info.channels]).toBeGreaterThan(200);
      // Asked again with the job done: nothing is drawn or paid for twice.
      const before = calls.length;
      await work(started);
      expect(calls).toHaveLength(before);
    });

    it("puts a picture on a post that is there, never on a live one, and says when it cannot draw", async () => {
      const { b } = await h.signedIn();
      ai();
      const { post_id } = await done(b, "create_post", { caption: "Mine", platform: "facebook" });
      const started = await done(b, "generate_image", { topic: "A chair", post_id });
      await work(started);
      expect(await post(post_id)).toMatchObject({ content: "Mine", image: [{ id: expect.any(String), url: expect.any(String) }] });
      const late = await done(b, "generate_image", { topic: "A chair", post_id });
      await h.db.posts.update({ where: { id: post_id }, data: { state: "PUBLISHED", image: [] } });
      await work(late);
      expect((await post(post_id)).image).toEqual([]);
      await refused(b, "generate_image", { topic: "A chair", post_id }, "POST_LOCKED");
      await refused(b, "generate_image", { topic: "A chair", post_id: "nope" }, "POST_NOT_FOUND");
      await refused(b, "generate_image", {}, "MISSING_TOPIC");
      ai(text, false);
      const failed = await done(b, "generate_image", { topic: "A chair" });
      await work(failed);
      expect(await status(b, failed.job_id)).toMatchObject({ status: "failed", error: expect.any(String), posts: [] });
      const { b: stranger } = await h.signedIn("other@example.com");
      expect((await stranger.get(`/api/marketing/jobs/${failed.job_id}`)).status).toBe(404);
    });

    it("makes a carousel of ten slides at most, each with its picture", async () => {
      const { b } = await h.signedIn();
      const slides = Array.from({ length: 14 }, (_, i) => ({ slide_number: i + 1, title: `Slide ${i + 1}`, key_message: "Message", image_prompt: `Scene ${i + 1}` }));
      const calls = ai((system: string) => (expect(system).toContain("10-slide instagram carousel"), { caption: "Swipe", hashtags: ["tips"], slides }));
      const started = await done(b, "generate_carousel", { topic: "Ten tips", slide_count: 12 });
      await work(started);
      const { posts: [made], ...job } = await status(b, started.job_id);
      expect(job.status).toBe("completed");
      expect(made).toMatchObject({ post_type: "carousel", content: "Swipe", hashtags: ["tips"] });
      expect(made.slides).toHaveLength(10);
      expect(made.image).toHaveLength(10);
      expect(made.slides.every((s: Row) => s.image_url)).toBe(true);
      expect(calls.filter((c) => c.path.includes("images"))[1].body.prompt).toMatch(/^Scene 2 /);
      ai({ slides: [] });
      const empty = await done(b, "generate_carousel", { topic: "Nothing" });
      await work(empty);
      expect(await status(b, empty.job_id)).toMatchObject({ status: "failed", posts: [] });
      ai({ caption: "Swipe", slides: slides.slice(0, 3) }, false);
      const bare = await done(b, "generate_carousel", { topic: "No pictures" });
      await work(bare);
      const { posts: [plain] } = await status(b, bare.job_id);
      expect(plain.slides.map((s: Row) => [s.title, s.image_url])).toEqual([["Slide 1", null], ["Slide 2", null], ["Slide 3", null]]);
    });

    it("follows the way the brand tells a story", async () => {
      const { b, org } = await h.signedIn();
      await library(org.id, { narrative_arc: { primary_style: "problem to solution", slide_count: 7, text_density: "one line", "7_slide": { slide_1: "Name the pain", slide_7: "Invite" } } });
      const calls = ai({ caption: "Swipe", slides: [{ title: "One" }] });
      await work(await done(b, "generate_carousel", { topic: "Our way", slide_count: 4, style: "Realistic" }));
      const system = calls[0].body.messages[0].content;
      for (const part of ["7-slide instagram carousel", '"Realistic" style', "problem to solution", "one line", "Name the pain", "Invite"]) expect(system).toContain(part);
    });

    it("makes a batch from a list, with or without pictures, and tells who asked", async () => {
      const { b, org } = await h.signedIn();
      const calls = ai();
      const started = await done(b, "generate_batch", { items: ["First", { topic: "Second", platform: "linkedin" }, "", { platform: "x" }] });
      expect(started).toMatchObject({ kind: "batch", items_count: 2, with_images: false, content_type: "posts" });
      await work(started);
      const { posts, ...job } = await status(b, started.job_id);
      expect(job).toMatchObject({ status: "completed", produced: 2, failed: 0 });
      expect(posts.map((p: Row) => [p.topic, p.platform, p.post_type, p.image])).toEqual([["First", "instagram", "post", null], ["Second", "linkedin", "post", null]]);
      expect(calls.some((c) => c.path.includes("images"))).toBe(false);
      expect(await h.db.notifications.count({ where: { organization_id: org.id, type: "content_ready" } })).toBe(1);
      const drawnToo = await done(b, "generate_batch", { items: ["Third"], with_images: true });
      await work(drawnToo);
      expect((await status(b, drawnToo.job_id)).posts).toMatchObject([{ post_type: "image", image: [{ url: expect.any(String) }] }]);
    });

    it("splits one theme into several subjects, and makes real carousels of them", async () => {
      const { b } = await h.signedIn();
      ai((system: string) => (system.includes("weekly content theme") ? { topics: ["Oak", "Walnut", "Pine"] } : system.includes("TASK: generate_carousel") ? { caption: "Swipe", slides: [{ title: "One", image_prompt: "Wood" }] } : text));
      const started = await done(b, "generate_batch", { topic: "Kinds of wood", count: 3, content_type: "carousels" });
      expect(started).toMatchObject({ items_count: 3, content_type: "carousels", with_images: true });
      await work(started);
      const { posts } = await status(b, started.job_id);
      expect(posts.map((p: Row) => [p.topic, p.post_type, p.slides.length, p.image.length])).toEqual([["Oak", "carousel", 1, 1], ["Walnut", "carousel", 1, 1], ["Pine", "carousel", 1, 1]]);
      await refused(b, "generate_batch", { items: Array(101).fill("T") }, "TOO_MANY_ITEMS");
      await refused(b, "generate_batch", { items: ["", "  "] }, "NO_ITEMS");
    });

    it("keeps what was made when the AI money runs out, and goes on past one topic that failed", async () => {
      const { b, org } = await h.signedIn();
      ai();
      const writer = h.app.get(ContentWriter);
      const real = writer.copy.bind(writer);
      const spy = jest.spyOn(writer, "copy").mockImplementation(async (who, ask, skill) => {
        if (ask.topic === "Second") throw new AiQuotaError("tenant_budget", "No more");
        return real(who, ask, skill);
      });
      const started = await done(b, "generate_batch", { items: ["First", "Second", "Third"] });
      await work(started);
      expect(await status(b, started.job_id)).toMatchObject({ status: "failed", error: "quota_reached", produced: 1, posts: [{ topic: "First" }] });
      expect(await h.db.notifications.count({ where: { type: "content_failed" } })).toBe(1);
      spy.mockRestore();
      await library(org.id, { forbidden_topics: ["politics"] });
      ai((_s: string, user: string) => ({ ...text, caption: user.includes("TOPIC: Bad") ? "Politics" : "Fine" }));
      const mixed = await done(b, "generate_batch", { items: ["Bad", "Good"] });
      await work(mixed);
      expect(await status(b, mixed.job_id)).toMatchObject({ status: "partial", produced: 1, failed: 1, posts: [{ topic: "Good" }] });
      // A worker that died says so, and only for work that was not done.
      await h.app.get(ContentJobs).lost(mixed.job_id, "gone");
      expect((await status(b, mixed.job_id)).status).toBe("partial");
      const dead = await done(b, "generate_batch", { items: ["Never"] });
      await h.app.get(ContentJobs).lost(dead.job_id, "gone");
      expect(await status(b, dead.job_id)).toMatchObject({ status: "failed", error: "gone" });
    });

    it("tries whether pictures can be made at all", async () => {
      const { b } = await h.signedIn();
      ai();
      expect(await done(b, "test_gemini")).toMatchObject({ ok: true, key_present: true, reason: null });
      ai(text, false);
      expect(await done(b, "test_gemini")).toMatchObject({ ok: false, key_present: true, reason: "image_generation_failed" });
      delete process.env.OPENAI_API_KEY;
      expect(await done(b, "test_gemini")).toMatchObject({ ok: false, key_present: false, reason: "no_image_key_configured" });
      expect(await h.db.media.count()).toBe(0);
    });
  });

  describe("the posts", () => {
    it("takes a post written by hand with files of the library", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const { org: other } = await h.account("other@example.com");
      const [mine, theirs, clip] = [await file(org.id), await file(other.id), await video(org.id)];
      const { post_id } = await done(b, "create_post", { caption: " By hand ", platform: "TikTok", post_type: "video", topic: "Mine", hashtags: "#a, b", media_ids: [mine.id, clip.id] });
      expect(await post(post_id)).toMatchObject({ content: "By hand", platform: "tiktok", post_type: "video", topic: "Mine", hashtags: ["a", "b"], state: "DRAFT", integration_id: null, image: [{ id: mine.id }, { id: clip.id, is_video: true }] });
      await refused(b, "create_post", { caption: "" }, "MISSING_CAPTION");
      for (const media_id of [theirs.id, "nope"]) await refused(b, "create_post", { caption: "Text", media_id }, "MEDIA_NOT_FOUND");
      for (const platform of ["youtube", "snapchat", "threads"]) expect((await post((await done(b, "create_post", { caption: "Text", platform })).post_id)).platform).toBe(platform);
      expect((await act(b, "create_post", { caption: "x".repeat(5001) })).status).toBe(422);
    });

    it("changes a draft, its files too, until it is live", async () => {
      const { b, org } = await h.signedIn();
      const facebook = await card(org.id);
      const mine = await file(org.id);
      const { post_id } = await done(b, "create_post", { caption: "First" });
      await done(b, "update_post", { post_id, caption: "Second", platform: "facebook", hashtags: ["new"], cta: "Call us", media_id: mine.id });
      expect(await post(post_id)).toMatchObject({ content: "Second", platform: "facebook", integration_id: facebook.id, hashtags: ["new"], cta: "Call us", image: [{ id: mine.id }] });
      await done(b, "update_post", { post_id, media_id: "" });
      expect(await post(post_id)).toMatchObject({ content: "Second", image: [] });
      await refused(b, "update_post", { post_id }, "NOTHING_TO_UPDATE");
      await refused(b, "update_post", { post_id, media_id: "nope" }, "MEDIA_NOT_FOUND");
      await h.db.posts.update({ where: { id: post_id }, data: { state: "ERROR" } });
      await done(b, "update_post", { post_id, caption: "Mended" });
      await h.db.posts.update({ where: { id: post_id }, data: { state: "PUBLISHED" } });
      expect((await refused(b, "update_post", { post_id, caption: "Too late" }, "POST_LOCKED")).post_status).toBe("PUBLISHED");
      expect((await post(post_id)).content).toBe("Mended");
    });

    it("deletes a post, and never sees those of another workspace", async () => {
      const { b } = await h.signedIn();
      const { b: stranger } = await h.signedIn("other@example.com");
      const { post_id } = await done(b, "create_post", { caption: "Mine" });
      const at = new Date(Date.now() + DAY).toISOString();
      for (const [action, extra] of [["update_post", { caption: "Theirs" }], ["delete_post", {}], ["publish_post", {}], ["schedule_post", { scheduled_at: at }]] as const) await refused(stranger, action, { post_id, ...extra }, "POST_NOT_FOUND");
      await done(b, "delete_post", { post_id });
      await refused(b, "delete_post", { post_id }, "POST_NOT_FOUND");
      await refused(b, "delete_post", {}, "POST_NOT_FOUND");
    });

    it("keeps the draft and says what is missing when a channel is not connected", async () => {
      const { b, org } = await h.signedIn();
      const { post_id } = await done(b, "create_post", { caption: "Hello", platform: "linkedin" });
      const at = new Date(Date.now() + DAY).toISOString();
      for (const action of ["publish_post", "schedule_post"]) expect((await refused(b, action, { post_id, scheduled_at: at }, "MISSING_EXTERNAL_CREDS")).platform).toBe("linkedin");
      await card(org.id, "linkedin", { token_expiration: new Date(Date.now() - DAY) });
      await refused(b, "publish_post", { post_id }, "MISSING_EXTERNAL_CREDS");
      await card(org.id, "instagram");
      await refused(b, "publish_post", { post_id, platform: "instagram" }, "REQUIRES_MEDIA");
      const { post_id: threads } = await done(b, "create_post", { caption: "Hello", platform: "threads" });
      await refused(b, "publish_post", { post_id: threads }, "UNSUPPORTED_PLATFORM");
      expect((await post(post_id)).state).toBe("DRAFT");
    });

    it("plans a post for a channel that is connected", async () => {
      const { b, org } = await h.signedIn();
      const facebook = await card(org.id);
      const { post_id } = await done(b, "create_post", { caption: "Later", platform: "facebook" });
      const at = new Date(Date.now() + DAY).toISOString();
      expect(await done(b, "schedule_post", { post_id, scheduled_at: at })).toMatchObject({ post_id, scheduled_at: at });
      expect(await post(post_id)).toMatchObject({ state: "QUEUE", integration_id: facebook.id, published_at: new Date(at) });
      for (const scheduled_at of [undefined, "soon"]) expect((await act(b, "schedule_post", { post_id, scheduled_at })).status).toBe(422);
    });
  });

  describe("going out", () => {
    it("publishes to Facebook with the hashtags under the text", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "facebook");
      const calls = fake(({ path }) => (path.endsWith("/feed") ? { id: "page1_9" } : { data: [] }));
      const { post_id } = await done(b, "create_post", { caption: "Hello #One", platform: "instagram", hashtags: ["one", "two"] });
      expect(await done(b, "publish_post", { post_id, platform: "facebook" })).toMatchObject({ status: "ok", external_post_id: "page1_9" });
      expect(calls.find((c) => c.path.endsWith("/feed"))!.body.message).toBe("Hello #One\n\n#two");
      expect(await post(post_id)).toMatchObject({ state: "PUBLISHED", platform: "facebook", content: "Hello #One", error: null });
      await refused(b, "publish_post", { post_id }, "POST_LOCKED");
    });

    it("says why the network refused, and lets the post be sent again", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "facebook");
      const { post_id } = await done(b, "create_post", { caption: "Hello", platform: "facebook" });
      fake(() => ({ status: 400, error: { message: "Too many posts today" } }));
      expect((await refused(b, "publish_post", { post_id }, "PUBLISH_FAILED")).message).toContain("Too many posts today");
      expect((await post(post_id)).state).toBe("ERROR");
      fake(({ path }) => (path.endsWith("/feed") ? { id: "page1_10" } : { data: [] }));
      await done(b, "publish_post", { post_id });
      expect((await post(post_id)).state).toBe("PUBLISHED");
    });

    it("gives a reel its own road on Facebook", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "facebook");
      const clip = await video(org.id);
      const make = async () => (await done(b, "create_post", { caption: "Watch", platform: "facebook", post_type: "reel", media_id: clip.id })).post_id;
      const calls = fake(({ path, body }) => (path.startsWith("rupload") ? { success: true } : body.upload_phase === "start" ? { video_id: "v1", upload_url: "https://rupload.facebook.com/v1" } : { success: true }));
      const post_id = await make();
      expect(await done(b, "publish_post", { post_id })).toMatchObject({ external_post_id: "v1" });
      expect(calls.map((c) => [c.path.split("/").pop(), c.body.upload_phase, c.headers.get("file_url")])).toEqual([["video_reels", "start", null], ["v1", undefined, expect.stringContaining("clip.mp4")], ["video_reels", "finish", null]]);
      expect(calls[2].body).toMatchObject({ video_state: "PUBLISHED", description: "Watch" });
      fake(() => ({ status: 400, error: { message: "Reels are not allowed here" } }));
      expect((await refused(b, "publish_post", { post_id: await make() }, "PUBLISH_FAILED")).error).toContain("Reels are not allowed here");
    });

    it("sends Instagram a picture it takes, and a story without words", async () => {
      const { b, org } = await h.signedIn();
      await connect(org.id, "instagram");
      const tall = await file(org.id, "tall.png", await picture(600, 1200, "#0000ff"));
      const answer = ({ path }: { path: string }) => (path.endsWith("/media_publish") ? { id: "live" } : path.endsWith("/container") ? { status_code: "FINISHED" } : path.endsWith("/media") ? { id: "container" } : { permalink: "https://instagram.com/p/1" });
      let calls = fake(answer);
      const { post_id } = await done(b, "create_post", { caption: "Tall", platform: "instagram", media_id: tall.id });
      expect(await done(b, "publish_post", { post_id })).toMatchObject({ url: "https://instagram.com/p/1" });
      const sent = calls.find((c) => c.path.endsWith("/media"))!.body;
      expect(sent.caption).toBe("Tall");
      expect(await sharp(localFile(sent.image_url)!).metadata()).toMatchObject({ format: "jpeg", width: 1080, height: 1080 });
      expect((await post(post_id)).image).toMatchObject([{ id: tall.id, url: h.app.get(MediaService).url(tall) }]);
      calls = fake(answer);
      const story = await done(b, "create_post", { caption: "Not said", platform: "instagram", post_type: "story", media_id: tall.id });
      await done(b, "publish_post", { post_id: story.post_id });
      const body = calls.find((c) => c.path.endsWith("/media"))!.body;
      expect(body).toMatchObject({ media_type: "STORIES", image_url: h.app.get(MediaService).url(tall) });
      expect(body).not.toHaveProperty("caption");
    });
  });

  describe("the screen", () => {
    it("opens with what is connected, and only that", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const { org: other } = await h.account("other@example.com");
      await card(org.id, "linkedin", { token_expiration: new Date(Date.now() - DAY) });
      await card(org.id, "twitter", { access_token: "secret-token" });
      await card(org.id, "whatsapp");
      await card(other.id, "facebook");
      await library(org.id);
      const res = await b.get("/api/marketing/compose").expect(200);
      expect(res.body).toMatchObject({ ai_ready: true, connected: ["x"], library_version: 3, pillars: [{ id: "p1", name: "Technical Deep Dives" }], brand: { logo_path: null, primary_color: null, handle: null }, limits: { x: 280 }, recent: [], jobs: [] });
      expect(res.text).not.toContain("secret-token");
    });

    it("keeps the brand: its logo, its colour and its name", async () => {
      const { b, org } = await h.signedIn("user@example.com", "USER");
      const { org: other } = await h.account("other@example.com");
      expect((await done(b, "save_branding", { primary_color: "1a2b3c", handle: "@maya" })).brand).toEqual({ logo_path: null, primary_color: "#1a2b3c", handle: "@maya" });
      expect((await done(b, "save_branding", { primary_color: "blue" })).brand).toEqual({ logo_path: null, primary_color: null, handle: "@maya" });
      const upload = (bytes: Buffer) => b.agent.post("/api/marketing/logo").set("X-XSRF-TOKEN", b.token).attach("file", bytes, "logo.png");
      const { brand } = (await upload(await picture(40, 40)).expect(201)).body;
      expect(brand.logo_path).toMatch(/\.png$/);
      await upload(Buffer.from("not a picture")).expect(422);
      const theirs = h.app.get(MediaService).url(await file(other.id));
      await refused(b, "save_branding", { logo_path: theirs }, "LOGO_NOT_FOUND");
      expect((await done(b, "get_branding")).brand).toEqual({ ...brand, handle: "@maya" });
      expect((await done(b, "save_branding", { logo_path: "" })).brand.logo_path).toBeNull();
      expect(await h.db.business_settings.count({ where: { organization_id: org.id } })).toBe(1);
    });
  });
});
