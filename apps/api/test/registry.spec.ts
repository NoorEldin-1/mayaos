import { z } from "zod";
import { ActionRegistry, defineAction, refuse } from "../src/business/actions/registry";
import { type Harness, startApp } from "./harness";

describe("Action registry", () => {
  let h: Harness;
  let registry: ActionRegistry;
  const ran = jest.fn();
  beforeAll(async () => {
    h = await startApp();
    registry = h.app.get(ActionRegistry);
    const base = { engine: "TestBench", module: "test-bench", role: "ADMIN", risk: "safe", via: ["http"] } as const;
    registry.register([
      defineAction({ ...base, name: "rename", input: z.object({ id: z.string(), name: z.string().min(1) }), run: async (ctx, input) => {
        ran(ctx.organizationId, input);
        const row = await h.db.crm_contacts.findFirst({ where: { id: input.id, organization_id: ctx.organizationId } });
        if (!row) throw refuse("not_found", "Not found.");
        return h.db.crm_contacts.update({ where: { id: row.id }, data: { name: input.name } });
      } }),
      defineAction({ ...base, name: "look", role: "USER", reads: true, input: z.object({}), run: async () => ({ ok: true }) }),
      defineAction({ ...base, name: "behind", role: "USER", via: ["job"], input: z.object({}), run: async () => ({ ok: true }) }),
    ]);
  });
  beforeEach(async () => {
    ran.mockClear();
    await h.reset();
  });
  afterAll(() => h.app.close());

  const url = "/api/app/test-bench/run";

  it("runs an action and writes it in the activity log, but not a look", async () => {
    const { b, org, user } = await h.signedIn();
    const contact = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Sara" } });
    const res = await b.post(url, { action: "rename", input: { id: contact.id, name: "Mona" } }).expect(200);
    expect(res.body).toMatchObject({ id: contact.id, name: "Mona" });
    await b.post(url, { action: "look" }).expect(200, { ok: true });
    expect(await h.db.activity_log.findMany({ where: { organization_id: org.id } })).toMatchObject([{ user_id: user.id, action: "rename", entity: "test-bench", entity_id: contact.id }]);
  });

  it("refuses in a fixed order: action, section, way in, role, input", async () => {
    const { b, org } = await h.signedIn();
    const { b: member } = await h.signedIn("member@example.com", "USER", org.id);
    expect((await b.post(url, { action: "nothing" }).expect(422)).body.reason_code).toBe("UNKNOWN_ACTION");
    expect((await b.post("/api/app/nowhere/run", { action: "rename" }).expect(422)).body.reason_code).toBe("UNKNOWN_ACTION");
    expect((await b.post(url, { action: "behind" }).expect(422)).body.reason_code).toBe("UNKNOWN_ACTION");
    // The input is wrong too, but the role is looked at first.
    expect((await member.post(url, { action: "rename" }).expect(403)).body.reason_code).toBe("permission_denied");
    expect((await b.post(url, { action: "rename", input: { id: "x" } }).expect(422)).body.errors).toHaveProperty("name");

    await h.db.workspace_modules.create({ data: { organization_id: org.id, module: "test-bench", enabled: false } });
    expect((await member.post(url, { action: "rename" }).expect(403)).body).toMatchObject({ reason_code: "module_disabled", module: "test-bench" });
    expect(ran).not.toHaveBeenCalled();
  });

  it("does not find a row of another workspace", async () => {
    const { org } = await h.signedIn();
    const { b: stranger } = await h.signedIn("other@example.com");
    const contact = await h.db.crm_contacts.create({ data: { organization_id: org.id, name: "Sara" } });
    expect((await stranger.post(url, { action: "rename", input: { id: contact.id, name: "x" } }).expect(404)).body.reason_code).toBe("not_found");
    expect(await h.db.activity_log.count()).toBe(0);
  });

  it("needs a sign-in and refuses the same name twice", async () => {
    const visitor = await h.browser();
    await visitor.post(url, { action: "look" }).expect(401);
    expect(() => registry.register([registry.get("TestBench", "look")!])).toThrow("registered twice");
  });
});
