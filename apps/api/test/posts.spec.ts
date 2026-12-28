import { decryptString } from "../src/common/crypto";
import { IntegrationsService } from "../src/integrations/integrations.service";
import { Authorization, Connection, PostData, Provider, PublishResult, PublishStatus } from "../src/integrations/provider";
import { Publisher } from "../src/posts/publisher.service";
import { PublishQueue } from "../src/posts/publish.queue";
import { Harness, startApp } from "./harness";

class FakeNetwork extends Provider {
  readonly identifier = "fake";
  readonly name = "Fake";
  sent: { token: string | null; post: PostData }[] = [];
  error: string | null = null;
  status: PublishStatus = { state: "published" };
  redirectUrl = () => "https://example.com";
  async handleCallback(): Promise<Authorization> {
    throw new Error("unused");
  }
  async publish(connection: Connection, post: PostData): Promise<PublishResult> {
    await new Promise((r) => setTimeout(r, 30));
    if (this.error) throw new Error(this.error);
    this.sent.push({ token: connection.access_token, post });
    return { id: "42", url: "https://example.com/42", verify: ["42"] };
  }
  async publishStatus(): Promise<PublishStatus> {
    return this.status;
  }
}

describe("posts", () => {
  let h: Harness;
  const network = new FakeNetwork();

  beforeAll(async () => {
    h = await startApp([network]);
  });
  beforeEach(async () => {
    await h.reset();
    Object.assign(network, { sent: [], error: null, status: { state: "published" } });
  });
  afterAll(() => h.app.close());

  async function connected(email = "owner@example.com") {
    const me = await h.signedIn(email, "SUPERADMIN");
    const connection = await h.app.get(IntegrationsService).create(me.org.id, "fake", { name: "Page", provider_identifier: "1", access_token: "secret-token" });
    return { ...me, connection };
  }

  it("publishes now and never exposes the stored token", async () => {
    const { b, connection } = await connected();
    const res = await b.post("/api/posts", { content: "Hello", integration_id: connection.id, state: "QUEUE" }).expect(201);
    expect(res.body).toMatchObject({ state: "PUBLISHED", release_id: "42", release_url: "https://example.com/42", integration: { name: "Page" } });
    expect(network.sent[0]).toMatchObject({ token: "secret-token", post: { content: "Hello" } });
    expect(JSON.stringify(res.body)).not.toMatch(/access_token|additional_settings/);
    const stored = (await h.db.integrations.findUniqueOrThrow({ where: { id: connection.id } })).access_token!;
    expect(stored).not.toContain("secret");
    expect(decryptString(stored)).toBe("secret-token");
    expect(await h.app.get(PublishQueue).queue.getDelayedCount()).toBe(1);
  });

  it("reports a failed publish and tells the owner", async () => {
    const { b, connection, user } = await connected();
    network.error = "Token expired";
    const res = await b.post("/api/posts", { content: "Hello", integration_id: connection.id, state: "QUEUE" }).expect(422);
    expect(res.body).toMatchObject({ message: "Token expired", post: { state: "ERROR" } });
    expect((await b.get("/api/analytics/errors")).body.total).toBe(1);
    expect(await h.db.notifications.count({ where: { user_id: user.id, type: "post_failed" } })).toBe(1);
  });

  it("publishes a due post once, even when asked twice at the same time", async () => {
    const { b, connection } = await connected();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    const { id } = (await b.post("/api/posts", { content: "Later", integration_id: connection.id, state: "QUEUE", published_at: future }).expect(201)).body;
    const publisher = h.app.get(Publisher);
    await publisher.publishDue();
    expect(network.sent).toHaveLength(0);
    await h.db.posts.update({ where: { id }, data: { published_at: new Date(Date.now() - 1000) } });
    await Promise.all([publisher.publishDue(), publisher.publishDue()]);
    await publisher.publishDue();
    expect(network.sent).toHaveLength(1);
  });

  it("marks a post as failed when the network rejects it later", async () => {
    const { b, connection } = await connected();
    const { id } = (await b.post("/api/posts", { content: "Hi", integration_id: connection.id, state: "QUEUE" })).body;
    network.status = { state: "failed", reason: "too short" };
    await h.app.get(Publisher).verify({ postId: id, publishIds: ["42"], check: 1 });
    expect((await b.get(`/api/posts/${id}`)).body).toMatchObject({ state: "ERROR", error: "Fake rejected the post after accepting it: too short" });
  });

  it("edits, tags, lists and deletes a draft", async () => {
    const { b, org } = await connected();
    const tag = await h.db.tags.create({ data: { name: "news", organization_id: org.id } });
    const { id } = (await b.post("/api/posts", { content: "Draft", image: [{ url: "https://example.com/a.jpg", is_video: false }] }).expect(201)).body;
    const at = "2026-12-30T10:00:00.000Z";
    const saved = (await b.put(`/api/posts/${id}`, { content: "Edited", published_at: at, tags: [tag.id] }).expect(200)).body;
    expect(saved).toMatchObject({ content: "Edited", published_at: at, tags: [{ name: "news" }], image: [{ is_video: false }] });
    expect((await b.get("/api/posts?from=2026-12-30&to=2026-12-31")).body).toHaveLength(1);
    expect((await b.get("/api/analytics/overview")).body.totals.total).toBe(1);
    await b.del(`/api/posts/${id}`).expect(200);
    expect((await b.get("/api/posts")).body).toMatchObject({ data: [], total: 0 });
  });

  it("keeps workspaces apart", async () => {
    const mine = await connected();
    const { id } = (await mine.b.post("/api/posts", { content: "Private" })).body;
    const other = await h.signedIn("other@example.com");
    await other.b.get(`/api/posts/${id}`).expect(404);
    await other.b.put(`/api/posts/${id}`, { content: "x" }).expect(404);
    await other.b.del(`/api/posts/${id}`).expect(404);
    await other.b.post("/api/posts", { content: "x", integration_id: mine.connection.id }).expect(422);
  });
});
