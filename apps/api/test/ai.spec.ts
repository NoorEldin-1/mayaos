import sharp from "sharp";
import { StrategyService } from "../src/ai/strategy.service";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { PublishQueue } from "../src/posts/publish.queue";
import { fake, Harness, startApp } from "./harness";

const answer = (content: object | string) => ({ choices: [{ message: { content: typeof content === "string" ? content : JSON.stringify(content) } }] });

describe("AI and strategy", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startApp();
  });
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
    return h.reset();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    delete process.env.OPENAI_API_KEY;
    await h.app.close();
  });

  it("writes posts, and says so when no key is set", async () => {
    const { b } = await h.signedIn();
    fake(() => answer({ posts: ["one", "two"] }));
    expect((await b.post("/api/ai/generate-posts", { topic: "coffee" }).expect(200)).body).toEqual({ posts: ["one", "two"] });
    delete process.env.OPENAI_API_KEY;
    expect((await b.get("/api/ai/status").expect(200)).body).toEqual({ enabled: false });
    await b.post("/api/ai/improve", { content: "x" }).expect(503);
  });

  it("plans a week, attaches the media and approves a draft", async () => {
    const { b, org, user } = await h.signedIn();
    expect((await b.get("/api/strategy").expect(200)).body).toBeNull();
    const store = h.app.get(IntegrationsService);
    for (const identifier of ["instagram", "facebook"]) await store.create(org.id, identifier, { name: identifier, provider_identifier: identifier, access_token: "t" });
    await b.post("/api/strategy", { brand_name: "Maya", channels: ["instagram", "facebook"], weekly_cadence: 1, image_count: 9 }).expect(201);
    const { run_id } = (await b.post("/api/strategy/plan").expect(202)).body;

    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const post = (channel: string) => ({ channel, content: `hello ${channel}`, day_offset: 2, time: "09:30", image_prompt: "" });
    fake(({ path }) => (path.endsWith("/images/generations") ? { data: [{ b64_json: png.toString("base64") }] } : answer({ posts: [post("instagram"), post("instagram"), post("facebook"), post("myspace")] })));
    const strategy = h.app.get(StrategyService);
    await strategy.execute(run_id);
    await strategy.execute(run_id);
    expect((await b.get(`/api/strategy/runs/${run_id}`).expect(200)).body).toMatchObject({ status: "done", posts_created: 2 });

    const drafts = (await b.get("/api/strategy/drafts").expect(200)).body;
    expect(drafts).toHaveLength(2);
    const instagram = drafts.find((d: { integration: { identifier: string } }) => d.integration.identifier === "instagram");
    expect(new Date(instagram.published_at).toISOString()).toContain("T09:30:00");
    await b.post(`/api/strategy/posts/${instagram.id}/approve`).expect(422);

    const jobs = await h.app.get(PublishQueue).queue.getJobs(["waiting", "prioritized"]);
    const media = jobs.filter((j) => j.name === "draft-media");
    expect(media).toHaveLength(2);
    for (const job of media) await strategy.attachMedia(job.data);
    expect((await b.post(`/api/strategy/posts/${instagram.id}/approve`).expect(200)).body).toMatchObject({ state: "QUEUE", image: [{ url: expect.stringContaining("/storage/media/") }] });
    expect(await h.db.notifications.count({ where: { user_id: user.id, type: "strategy_plan_ready" } })).toBe(1);
  });

  it("makes an image in the background", async () => {
    const { b } = await h.signedIn();
    const { job_id } = (await b.post("/api/ai/generate-image", { prompt: "a cup" }).expect(202)).body;
    await h.app.get(StrategyService).imageFailed(job_id, "no credit");
    expect((await b.get(`/api/ai/image-status/${job_id}`).expect(200)).body).toMatchObject({ status: "failed", error: "no credit" });
  });
});
