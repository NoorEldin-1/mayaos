import { z } from "zod";
import { ActionRegistry } from "../src/business/actions/registry";
import { Cache } from "../src/common/redis";
import { fake, type Harness, startApp } from "./harness";

const NASTY: unknown[] = [
  null, "", "   ", "a\u0000b", "\ud83d", "😀".repeat(200), "x".repeat(70_000), "-1", -1, 0, 0.1, 1e15, 1e308, "1e3", "abc", "0x1F", "١٢٣", true, [], {}, [null], [[]], { $gt: "" }, { length: 5 },
  "0001-01-01", "9999-12-31", "2026-02-30", "2026-13-45T99:99", "+275760-09-13T00:00:00Z", "'; DROP TABLE users; --", "../../etc/passwd", "__proto__", "7f3c1d52-9a4e-4b6f-8c21-5d0e9b7a6f34",
];

describe("Every action of every section", () => {
  let h: Harness;
  beforeAll(async () => void (h = await startApp()));
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  it("answers wrong values with a word about it, and never breaks", async () => {
    fake(() => ({ data: {} }));
    const { b, org } = await h.signedIn("wrong@example.com", "SUPERADMIN");
    const registry = h.app.get(ActionRegistry);
    const { redis } = h.app.get(Cache);
    const broken = new Set<string>();
    let [turn, actions] = [0, 0];
    for (const key of registry.keys()) {
      const [engine, name] = key.split(":");
      const action = registry.get(engine, name)!;
      if (!action.via.includes("http")) continue;
      actions++;
      const schema = z.toJSONSchema(action.input, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown> };
      const fields = Object.keys(schema.properties ?? {});
      const next = () => NASTY[turn++ % NASTY.length];
      const inputs: unknown[] = [{}, null, [], "x", Object.fromEntries(fields.map((f) => [f, next()])), Object.fromEntries(fields.map((f) => [f, next()])), ...fields.flatMap((f) => [{ [f]: next() }, { [f]: next() }])];
      await redis.flushdb();
      for (const input of inputs) {
        const { status } = await b.post(`/api/app/${engine}/run`, { action: name, input });
        if (status === 500) broken.add(`${key} ${JSON.stringify(input).slice(0, 160)}`);
      }
    }
    expect(actions).toBeGreaterThan(400);
    expect([...broken]).toEqual([]);
    // The workspace itself is still there and opens.
    expect(await h.db.organizations.count({ where: { id: org.id } })).toBe(1);
    await b.get("/api/page-props").expect(200);
  }, 600_000);
});
