import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import sharp from "sharp";
import { SiteBuilder } from "../src/business/website/builder.service";
import { SiteDomains } from "../src/business/website/domains.service";
import { PlatformService } from "../src/platform/platform.service";
import type { Browser, Row } from "./catalog-kit";
import { books, environment } from "./finance-kit";
import { fake, type Harness, startApp } from "./harness";

let h: Harness;
let drawn: string;
const env = environment();
const { runner } = books(() => h);
const { done } = runner("website");
const MORE = ["HOSTINGER_API_TOKEN", "WEBSITE_SERVER_IP", "WEBSITE_IMAGE_MAX"];
const before = { ...process.env };
let folder: string;

beforeAll(async () => {
  env.start();
  folder = mkdtempSync(join(tmpdir(), "maya-"));
  Object.assign(process.env, { AI_RETRY_SLEEP_MS: "1", AI_TEXT_FALLBACKS: "", AI_IMAGE_FALLBACKS: "", UPLOADS_DIR: folder });
  drawn = (await sharp({ create: { width: 8, height: 8, channels: 3, background: "#333" } }).png().toBuffer()).toString("base64");
  h = await startApp();
});
beforeEach(() => h.reset());
afterEach(async () => {
  jest.restoreAllMocks();
  for (const key of MORE) delete process.env[key];
  await platform({ website_builder: true, website_hosting: true, website_analytics: true, website_monthly_usd: null });
});
afterAll(async () => {
  await h.app.close();
  env.end();
  process.env = { ...before };
  rmSync(folder, { recursive: true, force: true });
});

const PAGES = [{ title: "Home", slug: "home", sections: [{ type: "hero", heading: "Fresh coffee", image_prompt: "a cup of coffee" }, { type: "features", heading: "Why us", items: [{ title: "Fast" }] }, { type: "contact", heading: "Write to us" }] }];
const SITE = { name: "Nile Coffee", brand: { primary: "#115e59", accent: "#b45309", font: "Manrope" }, pages: PAGES };
const PLAN = { name: "Nile Coffee", tagline: "Fresh", brand: { primary: "#115e59", font: "Comic Sans" }, tone: "warm", pages: [{ title: "Home", slug: "home", sections: [{ type: "hero", summary: "Welcome" }, { type: "gallery", summary: "Cups" }, { type: "hologram", summary: "No such thing" }] }] };
/** The AI answers this, and draws. Null means that it is down. */
const says = (content: unknown, draws = true) => fake(({ path }) => {
  if (path.includes("images")) return draws ? { data: [{ b64_json: drawn }] } : { status: 500, error: { message: "down" } };
  if (content === null) return { status: 500, error: { message: "down" } };
  return { model: "gpt-4o-mini", choices: [{ message: { content: JSON.stringify(typeof content === "function" ? content() : content) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } };
});
const chats = (calls: { path: string }[]) => calls.filter((c) => c.path.includes("chat")) as Row[];
const build = async (b: Browser, body: object = {}): Promise<Row> => {
  says(SITE);
  return (await b.post("/api/website/build", { prompt: "A coffee shop in Cairo", language: "en", ...body }).expect(200)).body;
};
const platform = (values: object) => h.app.get(PlatformService).save(values as never);

describe("plan and build", () => {
  it("shows what a site takes before it is made, as a share and never in dollars", async () => {
    const { b, org } = await h.signedIn();
    const calls = says(PLAN);
    const { body } = await b.post("/api/website/plan", { prompt: "A coffee shop", language: "en" }).expect(200);
    expect(body.plan).toMatchObject({ name: "Nile Coffee", brand: { primary: "#115e59" }, pages: [{ sections: [{ type: "hero" }, { type: "gallery" }] }] });
    expect(body.plan.brand).not.toHaveProperty("font");
    expect(body.estimate).toMatchObject({ pages: 1, sections: 2, images: 4, is_estimate: true });
    expect(JSON.stringify(body)).not.toMatch(/usd|cost|\$/i);
    expect(chats(calls)[0].body.messages[0].content).toMatch(/You plan websites[\s\S]*English/);
    expect(await h.db.sites.count()).toBe(0);
    expect(await h.db.ai_usage.findFirst({ where: { organization_id: org.id } })).toMatchObject({ function_name: "ai-website-plan" });
  });

  it("builds from the plan that was approved, and remembers what was said", async () => {
    const { b } = await h.signedIn();
    const calls = says(SITE);
    const { body } = await b.post("/api/website/build-from-plan", { plan: PLAN, prompt: "A coffee shop", language: "en", tier: "plus" }).expect(200);
    expect(body).toMatchObject({ name: "Nile Coffee", site_status: "draft", can_undo: false, brand: { primary: "#115e59", font: "Manrope" }, images: { state: null, missing: 1 }, messages: [{ role: "user", content: "A coffee shop" }, { role: "assistant" }] });
    expect(body.preview_html).toContain("Fresh coffee");
    expect(chats(calls)[0].body).toMatchObject({ model: "gpt-4.1-mini" });
    expect(chats(calls)[0].body.messages.at(-1).content).toContain("Welcome");
    expect((await b.get("/api/website/builder").expect(200)).body).toMatchObject({ access: { builder: true }, sites: [{ name: "Nile Coffee" }], tiers: [{ key: "standard" }, { key: "plus" }, { key: "best" }] });
  });

  it("starts from a template, and knows none that is not there", async () => {
    const { b } = await h.signedIn();
    const made = await build(b, { template: "restaurant" });
    expect(await h.db.sites.findUnique({ where: { id: made.id } })).toMatchObject({ source: "template", template_key: "restaurant" });
    const other = await build(b, { template: "constructor" });
    expect(await h.db.sites.findUnique({ where: { id: other.id } })).toMatchObject({ source: "ai", template_key: null });
    expect((await b.get("/api/website/templates/restaurant").expect(200)).body.html.ar).toContain('dir="rtl"');
    await b.get("/api/website/templates/nothing").expect(404);
  });

  it("refuses what cannot become a site", async () => {
    const { b } = await h.signedIn();
    says(SITE);
    await b.post("/api/website/build", { prompt: "ab" }).expect(422);
    await b.post("/api/website/build", { prompt: "A shop", tier: "gpt-99" }).expect(422);
    await b.post("/api/website/build-from-plan", { plan: { pages: Array(9).fill(PLAN.pages[0]) } }).expect(422);
    expect((await b.post("/api/website/build-from-plan", { plan: { pages: [{ title: "x", sections: [] }] } }).expect(422)).body.reason_code).toBe("INVALID_PLAN");
    for (const answer of [{}, { pages: [] }, { pages: [{ title: "x", sections: [] }] }, null]) {
      says(answer);
      expect((await b.post("/api/website/build", { prompt: "A shop" }).expect(422)).body.reason_code).toBe("BUILD_FAILED");
    }
    expect((await b.post("/api/website/plan", { prompt: "A shop" }).expect(422)).body.reason_code).toBe("PLAN_FAILED");
    expect(await h.db.sites.count()).toBe(0);
  });

  it("is for those who run the business, and each workspace has its own", async () => {
    const { b, org } = await h.signedIn();
    const site = await build(b);
    const staff = (await h.signedIn("staff@example.com", "USER", org.id)).b;
    await staff.get(`/api/website/sites/${site.id}`).expect(200);
    await staff.post("/api/website/build", { prompt: "A shop" }).expect(403);
    await staff.post(`/api/website/sites/${site.id}/undo`).expect(403);
    const boss = (await h.signedIn("boss@example.com", "MANAGER", org.id)).b;
    await boss.del(`/api/website/sites/${site.id}`).expect(403);
    await boss.post(`/api/website/sites/${site.id}/publish`).expect(403);
    const other = (await h.signedIn("other@example.com")).b;
    for (const send of [other.get(`/api/website/sites/${site.id}`), other.post(`/api/website/sites/${site.id}/edit`, { instruction: "Change it" }), other.post(`/api/website/sites/${site.id}/pages/add`, { title: "x" }), other.post(`/api/website/sites/${site.id}/publish`), other.post(`/api/website/sites/${site.id}/images`), other.del(`/api/website/sites/${site.id}`)]) expect((await send).status).toBe(404);
    expect((await other.get("/api/website/sites").expect(200)).body.sites).toEqual([]);
    await (await h.browser()).get("/api/website/sites").expect(401);
  });
});

describe("changes", () => {
  it("in words: the whole site comes back, with what was done", async () => {
    const { b } = await h.signedIn();
    const site = await build(b);
    const ids = site.structure.pages[0].sections.map((s: Row) => s.id);
    const next = structuredClone(site.structure.pages);
    next[0].sections[0].heading = "Hot coffee";
    const calls = says({ pages: next, note: "I changed the title." });
    const { body } = await b.post(`/api/website/sites/${site.id}/edit`, { instruction: "Say hot" }).expect(200);
    expect(body.structure.pages[0].sections.map((s: Row) => s.id)).toEqual(ids);
    expect(body).toMatchObject({ name: "Nile Coffee", brand: { primary: "#115e59" }, can_undo: true });
    expect(body.preview_html).toContain("Hot coffee");
    expect(body.messages.slice(-2)).toMatchObject([{ role: "user", content: "Say hot" }, { role: "assistant", content: "I changed the title." }]);
    expect(chats(calls)[0].body.messages.at(-1).content).toContain(ids[0]);
    says({ pages: [] });
    expect((await b.post(`/api/website/sites/${site.id}/edit`, { instruction: "Break it" }).expect(422)).body.reason_code).toBe("EDIT_FAILED");
    expect((await b.get(`/api/website/sites/${site.id}`)).body.messages).toHaveLength(4);
    await b.post(`/api/website/sites/${site.id}/edit`, { instruction: "x" }).expect(422);
  });

  it("by hand, and back again step by step", async () => {
    const { b } = await h.signedIn();
    const site = await build(b);
    const at = `/api/website/sites/${site.id}`;
    const hero = site.structure.pages[0].sections[0].id;
    const calls = says(null);
    const ok = async (path: string, body: object = {}): Promise<Row> => (await b.post(`${at}/${path}`, body).expect(200)).body;
    await ok("sections/update", { el: hero, changes: { heading: "One" } });
    await ok("sections/update", { el: hero, changes: { heading: "Two" } });
    const added = await ok("pages/add", { title: "Menu" });
    const page = added.structure.pages[1].id;
    await ok("sections/add", { page, type: "faq" });
    await ok("pages/reorder", { order: [page] });
    await ok("brand", { primary: "#000000", font: "Cairo", name: "Delta" });
    let now = await ok("sections/remove", { el: hero });
    expect(now).toMatchObject({ name: "Delta", brand: { primary: "#000000", accent: "#b45309", font: "Cairo" } });
    expect(now.structure.pages.map((p: Row) => [p.title, p.sections.map((s: Row) => s.type)])).toEqual([["Menu", ["hero", "faq"]], ["Home", ["features", "contact"]]]);
    for (let i = 0; i < 6; i++) now = await ok("undo");
    expect(now).toMatchObject({ name: "Nile Coffee", brand: { primary: "#115e59" } });
    expect(now.structure.pages[0].sections[0].heading).toBe("One");
    expect((await ok("undo")).structure).toEqual(site.structure);
    expect((await b.post(`${at}/undo`).expect(422)).body.reason_code).toBe("NOTHING_TO_UNDO");
    expect((await b.post(`${at}/pages/remove`, { page: site.structure.pages[0].id }).expect(422)).body).toMatchObject({ reason_code: "INVALID_EDIT", message: "A site must keep at least one page." });
    for (const [path, body] of [["brand", { primary: "red" }], ["brand", { font: "Comic Sans" }], ["sections/add", { page, type: "script" }], ["sections/move", { el: hero, dir: 5 }]] as const) await b.post(`${at}/${path}`, body).expect(422);
    await b.post(`${at}/pages/explode`, { page }).expect(404);
    // None of this asked the AI.
    expect(calls).toEqual([]);
  });

  it("a copy is a site of its own, and deleting takes everything along", async () => {
    const { b } = await h.signedIn();
    const site = await build(b);
    const copy = (await b.post(`/api/website/sites/${site.id}/duplicate`).expect(201)).body;
    expect(copy.name).toBe("Nile Coffee copy");
    await b.post(`/api/website/sites/${copy.id}/brand`, { name: "Other" }).expect(200);
    expect((await b.get(`/api/website/sites/${site.id}`)).body).toMatchObject({ name: "Nile Coffee", structure: site.structure });
    await b.del(`/api/website/sites/${site.id}`).expect(200);
    expect(await Promise.all([h.db.sites.count(), h.db.site_versions.count({ where: { site_id: site.id } }), h.db.site_messages.count()])).toEqual([1, 0, 0]);
  });

  it("two at once: the second one is told to wait", async () => {
    const { b } = await h.signedIn();
    const site = await build(b);
    let free = (): void => undefined;
    const held = new Promise<void>((r) => { free = r; });
    says(SITE);
    const spy = jest.spyOn(h.app.get(SiteBuilder) as never as { ask: () => Promise<unknown> }, "ask").mockImplementation(async () => { await held; return SITE; });
    const first = b.post(`/api/website/sites/${site.id}/edit`, { instruction: "Slow one" }).then((r) => r.status);
    while (!spy.mock.calls.length) await new Promise((r) => setTimeout(r, 10));
    expect((await b.post(`/api/website/sites/${site.id}/undo`)).body.reason_code).toBe("SITE_BUSY");
    free();
    expect(await first).toBe(200);
  });
});

describe("pictures", () => {
  const paint = (site: Row, user: string) => h.app.get(SiteBuilder).paint(site.id, user);
  const slow = () => jest.spyOn(h.app.get(SiteBuilder)["queue"].slow, "add").mockResolvedValue(undefined as never);

  it("are made once, by the worker, and stay through edits and undo", async () => {
    const { b, user, org } = await h.signedIn();
    const site = await build(b);
    const add = slow();
    const at = `/api/website/sites/${site.id}`;
    expect((await b.post(`${at}/images`).expect(200)).body.images).toMatchObject({ state: "working", left: 1 });
    await b.post(`${at}/images`).expect(200);
    expect(add).toHaveBeenCalledTimes(1);
    const calls = says(SITE);
    await paint(site, user.id);
    const { body } = await b.get(at).expect(200);
    const url = body.structure.pages[0].sections[0].image_url;
    expect(url).toMatch(/\/storage\/media\//);
    expect(body).toMatchObject({ images: { state: null, missing: 0, error: null } });
    expect(body.preview_html).toContain(url);
    expect(await h.db.ai_usage.count({ where: { organization_id: org.id, function_name: "ai-website-images" } })).toBe(1);
    expect((await b.post(`${at}/images`).expect(200)).body.images.state).toBeNull();
    expect(calls.filter((c) => c.path.includes("images"))).toHaveLength(1);
    await b.post(`${at}/sections/update`, { el: body.structure.pages[0].sections[0].id, changes: { heading: "New" } }).expect(200);
    expect((await b.post(`${at}/undo`).expect(200)).body.structure.pages[0].sections[0].image_url).toBe(url);
  });

  it("a picture that fails leaves its place, and there is a limit for one site", async () => {
    const { b, user } = await h.signedIn();
    const site = await build(b);
    slow();
    says(SITE, false);
    await b.post(`/api/website/sites/${site.id}/images`).expect(200);
    await paint(site, user.id);
    expect((await b.get(`/api/website/sites/${site.id}`)).body.images).toMatchObject({ state: "failed", error: "image_generation_failed", missing: 1 });
    process.env.WEBSITE_IMAGE_MAX = "0";
    expect((await b.post(`/api/website/sites/${site.id}/images`).expect(200)).body.images).toMatchObject({ state: "failed", missing: 0 });
  });

  it("stop when the allowance is used up, and work that was lost does not stay forever", async () => {
    const { b, user, org } = await h.signedIn();
    const site = await build(b);
    slow();
    await b.post(`/api/website/sites/${site.id}/images`).expect(200);
    await h.db.organizations.update({ where: { id: org.id }, data: { ai_enabled: false } });
    await paint(site, user.id);
    expect((await h.db.sites.findUniqueOrThrow({ where: { id: site.id } })).images_error).toBe("quota_reached");
    await h.db.sites.update({ where: { id: site.id }, data: { images_state: "working" } });
    await h.app.get(SiteBuilder).lost(site.id);
    expect(await h.db.sites.findUnique({ where: { id: site.id } })).toMatchObject({ images_state: "failed", images_left: 0 });
  });
});

describe("what the platform allows", () => {
  it("closes each part for everybody or for one workspace", async () => {
    const { b, org } = await h.signedIn();
    const site = await build(b);
    const root = await h.signedIn("root@example.com");
    await h.db.users.update({ where: { id: root.user.id }, data: { isSuperAdmin: true } });
    await b.put(`/api/admin/tenants/${org.id}/website`, { builder: false }).expect(403);
    expect((await root.b.put(`/api/admin/tenants/${org.id}/website`, { builder: false, monthly_usd_cap: 5 }).expect(200)).body.website_access).toEqual({ builder: false, monthly_usd_cap: 5 });
    await b.get(`/api/website/sites/${site.id}`).expect(404);
    expect((await b.get("/api/website/builder").expect(200)).body).toEqual({ access: { builder: false, hosting: true, analytics: true }, sites: [] });
    expect((await root.b.get("/api/website/builder")).body.access.builder).toBe(true);
    await root.b.put(`/api/admin/tenants/${org.id}/website`, { builder: null }).expect(200);
    await b.get(`/api/website/sites/${site.id}`).expect(200);
    await platform({ website_builder: false, website_hosting: false, website_analytics: false });
    await b.get(`/api/website/sites/${site.id}`).expect(404);
    await b.get("/api/website/analytics").expect(404);
    await b.post("/api/website/domains", { domain: "example.com" }).expect(404);
    await (await h.browser()).post("/website/track", { site: site.id }).expect(404);
  });

  it("the builder has a budget of its own, for one workspace and for all", async () => {
    const { b, org } = await h.signedIn();
    const spend = (organization_id: string, function_name: string, cost: number) => h.db.ai_usage.create({ data: { organization_id, feature: "text", function_name, model: "gpt-4o-mini", provider: "openai", cost } as never });
    await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "website", settings: { monthly_usd_cap: 1 } } });
    // Room enough for the workspace as a whole: only the budget of the sites is looked at here.
    await h.db.organizations.update({ where: { id: org.id }, data: { ai_cap: 1000 } });
    await spend(org.id, "ai-marketing-content", 50);
    const calls = says(SITE);
    await b.post("/api/website/build", { prompt: "A shop" }).expect(200);
    await spend(org.id, "ai-website-build", 1);
    calls.length = 0;
    expect((await b.post("/api/website/plan", { prompt: "A shop" }).expect(402)).body.reason_code).toBe("WEBSITE_BUDGET_REACHED");
    const site = await h.db.sites.findFirstOrThrow({ where: { organization_id: org.id } });
    expect((await b.post(`/api/website/sites/${site.id}/edit`, { instruction: "Change" }).expect(402)).body.reason_code).toBe("WEBSITE_BUDGET_REACHED");
    expect((await b.post(`/api/website/sites/${site.id}/images`).expect(200)).body).toMatchObject({ budget_reached: true });
    expect(calls).toEqual([]);
    const other = (await h.signedIn("other@example.com")).b;
    await platform({ website_monthly_usd: 1 });
    expect((await other.post("/api/website/plan", { prompt: "A shop" }).expect(402)).body.message).toContain("on the platform");
    await platform({ website_monthly_usd: null });
    says(PLAN);
    await other.post("/api/website/plan", { prompt: "A shop" }).expect(200);
  });
});

describe("publishing", () => {
  it("shows visitors the site as it was published, alone and without scripts", async () => {
    const { b, org } = await h.signedIn();
    const site = await build(b);
    const at = `/api/website/sites/${site.id}`;
    const visitor = await h.browser();
    await visitor.get(`/w/${site.slug}`).expect(404);
    const live = (await b.post(`${at}/publish`, { address: "Nile Coffee!" }).expect(200)).body;
    expect(live).toMatchObject({ site_status: "live", slug: "nile-coffee" });
    expect(live.published_url).toMatch(/\/w\/nile-coffee$/);
    const page = await visitor.get("/w/nile-coffee").set("Referer", "https://www.google.com/search?q=secret").set("User-Agent", "Mozilla/5.0").expect(200);
    expect(page.text).toContain("Fresh coffee");
    expect(page.text).not.toMatch(/<script|data-el-id/);
    expect(page.headers["content-security-policy"]).toMatch(/^sandbox (?!.*allow-(scripts|same-origin))/);
    await b.post(`${at}/sections/update`, { el: site.structure.pages[0].sections[0].id, changes: { heading: "Not yet" } }).expect(200);
    expect((await visitor.get("/w/nile-coffee").set("User-Agent", "Googlebot/2.1")).text).not.toContain("Not yet");
    await b.post(`${at}/publish`).expect(200);
    expect((await visitor.get("/w/nile-coffee").set("User-Agent", "Googlebot/2.1")).text).toContain("Not yet");
    // One visit: robots are not people. Nothing in it says who came.
    const visits = await h.db.site_visits.findMany({ where: { organization_id: org.id } });
    expect(visits).toMatchObject([{ path: "/", referrer: "google.com", event: "pageview", visitor: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect((await b.get(`/api/website/analytics?site=${site.id}`).expect(200)).body).toMatchObject({ pageviews: 1, visitors: 1, conversions: 0, top_pages: [{ path: "/", count: 1 }], top_sources: [{ host: "google.com", count: 1 }] });
    expect((await b.post(`${at}/unpublish`).expect(200)).body).toMatchObject({ site_status: "draft", published_url: null });
    await visitor.get("/w/nile-coffee").expect(404);
    const other = await build(b);
    await b.post(`${at}/publish`, { address: "ab" }).expect(422);
    expect((await b.post(`/api/website/sites/${other.id}/publish`, { address: "nile-coffee" }).expect(422)).body.message).toContain("taken");
  });

  it("the form works without scripts and makes a lead", async () => {
    const { b, org } = await h.signedIn();
    const site = await build(b);
    await b.post(`/api/website/sites/${site.id}/publish`).expect(200);
    const visitor = await h.browser();
    const send = (body: Record<string, string>) => visitor.agent.post(`/w/${site.slug}`).type("form").send(body);
    expect((await send({ name: "Bot", phone: "1", website: "spam" }).expect(200)).text).toContain("Thank you");
    expect((await send({ name: "Sara" }).expect(422)).text).toContain("Write a phone number or an email");
    expect(await h.db.crm_contacts.count({ where: { organization_id: org.id } })).toBe(0);
    expect((await send({ name: "Sara <b>", phone: "+201000000009", message: "Hi" }).expect(200)).text).toContain("We got your message");
    expect(await h.db.crm_contacts.findFirst({ where: { organization_id: org.id } })).toMatchObject({ phone: expect.stringContaining("1000000009"), source: "website" });
    expect((await b.get("/api/website/analytics")).body.conversions).toBe(1);
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await send({ name: `P${i}`, phone: `+20100000001${i}` })).status;
    expect(last).toBe(429);
  });

  it("the agent and automations can build, and publish only when it is allowed", async () => {
    const { b } = await h.signedIn();
    says(SITE);
    const made = await done(b, "build", { prompt: "A coffee shop" });
    expect(made).toMatchObject({ name: "Nile Coffee", pages: ["Home"] });
    expect((await done(b, "publish", { site: made.site })).url).toContain("/w/");
    await b.post("/api/app/website/run", { action: "publish", input: { site: "nobody" } }).expect(404);
    await platform({ website_hosting: false });
    await b.post("/api/app/website/run", { action: "publish", input: { site: made.site } }).expect(404);
  });

  it("an older page becomes a site, and its address leads there once it is published", async () => {
    const { b, org } = await h.signedIn();
    const page = await h.db.site_pages.create({ data: { organization_id: org.id, slug: "oldpage", title: "Nile", published: true, content: { tagline: "Fresh", cta: "Ask", form: true, language: "en", color: "#166534", sections: [{ heading: "What", body: "Coffee", items: ["Beans"] }] } } });
    const site = (await b.post(`/api/website/pages/${page.id}/convert`).expect(200)).body;
    expect(site).toMatchObject({ name: "Nile", brand: { primary: "#166534" } });
    expect((await b.post(`/api/website/pages/${page.id}/convert`).expect(200)).body.id).toBe(site.id);
    const visitor = await h.browser();
    expect((await visitor.get("/api/public/site/oldpage/meta")).body).toEqual({ title: "Nile", description: "Fresh" });
    await b.post(`/api/website/sites/${site.id}/publish`).expect(200);
    expect((await visitor.get("/api/public/site/oldpage/meta")).body.moved).toBe(`/w/${site.slug}`);
    await b.post(`/api/website/sites/${site.id}/unpublish`).expect(200);
    expect((await visitor.get("/api/public/site/oldpage/meta")).body.moved).toBeUndefined();
    await visitor.get("/api/public/site/oldpage").expect(200);
    await (await h.signedIn("other@example.com")).b.post(`/api/website/pages/${page.id}/convert`).expect(404);
  });
});

describe("domains", () => {
  const domains = () => h.app.get(SiteDomains);
  const connect = async (b: Browser, domain = "example.com"): Promise<Row> => (await b.post("/api/website/domains", { domain }).expect(200)).body.domain;
  const proves = (token: string) => jest.spyOn(domains(), "txt").mockImplementation(async () => ["v=spf1 -all", token]);
  const act = async (b: Browser, id: string, what: string) => (await b.post(`/api/website/domains/${id}/${what}`)).body as Row;
  /** The pages of the internet, by address. */
  const web = (pages: Record<string, string>) => jest.spyOn(global, "fetch").mockImplementation(async (url) => (String(url) in pages ? new Response(pages[String(url)]) : new Response("no", { status: 404 })));

  it("only public names can be connected", async () => {
    const { b } = await h.signedIn();
    expect(await connect(b, "https://WWW.Example.com/page?x=1")).toMatchObject({ domain: "example.com", status: "verifying", verified: false, meta_tag: expect.stringContaining("maya-site-verify"), txt: expect.stringMatching(/^maya-site-verify=\w{32}$/) });
    expect((await connect(b)).txt).toBe((await b.get("/api/website/domains")).body.domains[0].txt);
    for (const bad of ["127.0.0.1", "localhost", "http://10.0.0.1/", "printer.local", "[::1]"]) expect([bad, (await b.post("/api/website/domains", { domain: bad }).expect(422)).body.reason_code]).toEqual([bad, "HOST_NOT_ALLOWED"]);
    for (const bad of ["nothing", "a b.com", "-"]) await b.post("/api/website/domains", { domain: bad }).expect(422);
  });

  it("belongs to whoever proves it, by a DNS record or by a tag on the page", async () => {
    const { b } = await h.signedIn();
    const row = await connect(b);
    const txt = proves("nothing");
    web({ "https://example.com/": "<html><head></head></html>" });
    expect(await act(b, row.id, "verify")).toMatchObject({ verified: false, error: expect.stringContaining("not found") });
    web({ "https://example.com/": `<html><head>${row.meta_tag.replace("name=", 'data-x="1" name=')}</head></html>` });
    expect(await act(b, row.id, "verify")).toMatchObject({ verified: true, domain: { status: "verified", method: "meta" } });
    // The next owner shows a newer proof.
    const other = (await h.signedIn("other@example.com")).b;
    const theirs = await connect(other);
    expect((await other.post(`/api/website/domains/${row.id}/verify`)).status).toBe(404);
    web({});
    txt.mockImplementation(async () => [theirs.txt]);
    expect(await act(other, theirs.id, "verify")).toMatchObject({ verified: true, domain: { method: "txt" } });
    expect((await b.get("/api/website/domains")).body.domains[0]).toMatchObject({ verified: false, status: "verifying" });
  });

  it("does not carry a site before it is proven, and does after", async () => {
    const { b } = await h.signedIn();
    const site = await build(b);
    const row = await connect(b);
    expect((await b.post(`/api/website/sites/${site.id}/publish`, { domain: "example.com" }).expect(422)).body.reason_code).toBe("DOMAIN_NOT_VERIFIED");
    expect((await b.post(`/api/website/sites/${site.id}/publish`, { domain: "not-mine.com" }).expect(422)).body.reason_code).toBe("DOMAIN_NOT_VERIFIED");
    for (const what of ["bind", "check"]) expect((await act(b, row.id, what)).reason_code).toBe("DOMAIN_NOT_VERIFIED");
    const visitor = await h.browser();
    const at = (path: string) => visitor.agent.get(path).set("Host", "www.example.com");
    expect((await at("/.well-known/maya-site")).status).toBe(404);
    proves(row.txt);
    await act(b, row.id, "verify");
    const live = (await b.post(`/api/website/sites/${site.id}/publish`, { domain: "example.com" }).expect(200)).body;
    // The domain does not lead here yet, so the site gives the address that works.
    expect(live.published_url).toContain("/w/");
    expect((await at("/.well-known/maya-site").expect(200)).text).toBe(row.id);
    expect((await at("/").expect(200)).text).toContain("Fresh coffee");
    expect((await at("/").expect(200)).text).toContain('action="/"');
    await at("/api/page-props").expect(302);
    await visitor.agent.post("/").set("Host", "example.com").type("form").send({ name: "Sara", email: "s@example.com" }).expect(200);
    expect(await h.db.crm_contacts.count()).toBe(1);
    web({ "http://example.com/.well-known/maya-site": row.id });
    expect(await act(b, row.id, "check")).toMatchObject({ domain: { status: "ssl_pending" } });
    web({ "https://example.com/.well-known/maya-site": row.id });
    expect(await act(b, row.id, "check")).toMatchObject({ domain: { status: "live", ssl_status: "active" } });
    expect((await b.get(`/api/website/sites/${site.id}`)).body.published_url).toBe("https://example.com");
    await b.del(`/api/website/domains/${row.id}`).expect(200);
    expect((await b.get(`/api/website/sites/${site.id}`)).body.published_url).toContain("/w/");
    expect((await at("/")).status).toBe(404);
  });

  it("keeps the DNS that was there, leaves the mail alone, and can bring it back", async () => {
    const { b } = await h.signedIn();
    const row = await connect(b);
    proves(row.txt);
    await act(b, row.id, "verify");
    expect((await act(b, row.id, "bind")).reason_code).toBe("BIND_FAILED");
    expect((await b.get("/api/website/domains")).body.setup).toEqual({ server_ip: null, automatic: false });
    Object.assign(process.env, { HOSTINGER_API_TOKEN: "secret-token", WEBSITE_SERVER_IP: "203.0.113.9" });
    const old = [{ name: "@", type: "A", ttl: 300, records: [{ content: "198.51.100.1" }] }, { name: "@", type: "TXT", ttl: 300, records: [{ content: '"v=spf1 -all"' }] }, { name: "@", type: "MX", ttl: 300, records: [{ content: "10 mail.example.com." }] }];
    const calls: Row[] = [];
    let down = true;
    jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
      calls.push({ method: init!.method, url: String(url), auth: new Headers(init!.headers).get("authorization"), body: init!.body ? JSON.parse(String(init!.body)) : null });
      if (init!.method === "GET") return down ? new Response("{}", { status: 500 }) : new Response(JSON.stringify(old));
      return new Response("{}");
    });
    // Without a copy of what is there, nothing is changed.
    expect((await act(b, row.id, "bind")).reason_code).toBe("BIND_FAILED");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
    down = false;
    calls.length = 0;
    const bound = await act(b, row.id, "bind");
    expect(bound).toMatchObject({ domain: { status: "dns_pending", can_restore: true } });
    expect(JSON.stringify(bound)).not.toContain("secret-token");
    expect(calls[1]).toMatchObject({ method: "PUT", url: expect.stringContaining("/dns/v1/zones/example.com"), auth: "Bearer secret-token", body: { overwrite: true, zone: [{ name: "@", type: "A", records: [{ content: "203.0.113.9" }] }, { name: "www", type: "CNAME", records: [{ content: "example.com." }] }, { name: "@", type: "TXT", records: [{ content: '"v=spf1 -all"' }, { content: row.txt }] }] } });
    await act(b, row.id, "bind");
    calls.length = 0;
    expect(await act(b, row.id, "restore")).toMatchObject({ domain: { status: "verified", can_restore: false } });
    expect(calls).toMatchObject([{ method: "DELETE", body: { filters: [{ name: "www", type: "CNAME" }] } }, { method: "PUT", body: { zone: [old[0], old[1]] } }]);
    expect((await act(b, row.id, "restore")).reason_code).toBe("NOTHING_TO_RESTORE");
  });

  it("counts the visitors of a proven site only, and always answers the same", async () => {
    const { b, org } = await h.signedIn();
    const row = await connect(b);
    const visitor = await h.browser();
    const sent = (body: Record<string, string>, agent = "Mozilla/5.0") => visitor.agent.post("/website/track").set("User-Agent", agent).type("form").send(body);
    await sent({ site: row.id, path: "/" }).expect(204);
    expect(await h.db.site_visits.count()).toBe(0);
    proves(row.txt);
    await act(b, row.id, "verify");
    await sent({ site: row.id, path: "/menu?email=x@y.z", referrer: "https://news.example.org/a?b=c" }).expect(204);
    await sent({ site: row.id, path: "/menu", referrer: "https://example.com/" }).expect(204);
    await sent({ site: row.id, path: "/", event: "conversion" }, "Other browser").expect(204);
    for (const bad of [{ site: "nobody" }, { site: org.id }, { site: row.id, event: "purchase" }]) await sent(bad as Record<string, string>).expect(204);
    await sent({ site: row.id }, "Googlebot").expect(204);
    expect((await b.get("/api/website/analytics").expect(200)).body).toMatchObject({ pageviews: 2, visitors: 1, conversions: 1, top_pages: [{ path: "/menu", count: 2 }], top_sources: [{ host: "news.example.org", count: 1 }] });
    expect((await (await h.signedIn("other@example.com")).b.get("/api/website/analytics")).body.pageviews).toBe(0);
    expect((await visitor.get("/website/track.js").expect(200)).text).toContain("sendBeacon");
  });
});

test("a page that answers with an error is still checked, and the error counts", async () => {
  const { b } = await h.signedIn();
  jest.spyOn(global, "fetch").mockImplementation(async (url) => (String(url).endsWith("example.com/") ? new Response("<title>Something is broken here</title>", { status: 503 }) : new Response("", { status: 404 })));
  const { body } = await b.post("/api/website/audit", { url: "https://example.com/", language: "en" }).expect(201);
  expect(body.checks[0]).toMatchObject({ key: "answers", ok: false, value: "503" });
  expect((await b.post("/api/website/audit", { url: "http://127.0.0.1" }).expect(422)).body.reason_code).toBe("HOST_NOT_ALLOWED");
});
