import { z } from "zod";
import { ActionRegistry, keyOf } from "../src/business/actions/registry";
import { RESOURCES } from "../src/business/resources";
import { Cache } from "../src/common/redis";
import { type Door, doorsOf } from "./doors-kit";
import { fake, type Harness, startApp } from "./harness";

/** The one number everything in the other workspace has: itself, its owner and a row in every table. */
const X = "7f3c1d52-9a4e-4b6f-8c21-5d0e9b7a6f34";
const MARK = "tripwire";
type Browser = Awaited<ReturnType<Harness["browser"]>>;
interface Answer { status: number; text: string; body: { errors?: Record<string, unknown>; reason_code?: string } }

describe("Every door of the API", () => {
  let h: Harness;
  let registry: ActionRegistry;
  let doors: Door[];
  let look: string;

  beforeAll(async () => {
    h = await startApp();
    registry = h.app.get(ActionRegistry);
    doors = doorsOf(h);
  });
  beforeEach(() => h.reset());
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => h.app.close());

  const columns = () => h.db.$queryRaw<{ table_name: string; column_name: string; data_type: string; most: number | null; needed: boolean; own: boolean }[]>`
    SELECT c.table_name, c.column_name, c.data_type, c.character_maximum_length AS most, c.is_nullable = 'NO' AND c.column_default IS NULL AS needed, c.column_default IS NOT NULL AS own
    FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' ORDER BY c.table_name, c.ordinal_position`;

  /** A workspace with one row in every table that belongs to workspaces, all of them with the number X. */
  async function trap(): Promise<number> {
    const tables = new Map<string, Awaited<ReturnType<typeof columns>>>();
    for (const c of await columns()) tables.set(c.table_name, [...(tables.get(c.table_name) ?? []), c]);
    const theirs = [...tables].filter(([name, cols]) => ["organizations", "users"].includes(name) || cols.some((c) => c.column_name === "organization_id"));
    await h.db.$transaction(async (tx) => {
      // The rows point at each other by the same number, so the order they come in does not matter.
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = 'replica'");
      for (const [name, cols] of theirs) {
        const filled = cols.map((c) => [c.column_name, valueOf(c)] as const).filter(([, v]) => v !== null);
        await tx.$executeRawUnsafe(`INSERT INTO "${name}" (${filled.map(([c]) => `"${c}"`).join(",")}) VALUES (${filled.map(([, v]) => v).join(",")})`);
      }
    }, { timeout: 60_000 });
    const parts = theirs.map(([name, cols]) => {
      const key = name === "organizations" || name === "users" ? "id" : "organization_id";
      const mine = key === "id" ? "0" : `count(*) FILTER (WHERE "${key}"::text <> '${X}' AND x::text LIKE '%${X}%')`;
      return `SELECT '${name}' AS t, md5(coalesce(string_agg(x::text, '|') FILTER (WHERE "${cols.find((c) => c.column_name === key)!.column_name}"::text = '${X}'), '')) AS h, ${mine}::int AS n FROM "${name}" x`;
    });
    look = parts.join(" UNION ALL ");
    return theirs.length;
  }
  const state = async () => new Map((await h.db.$queryRawUnsafe<{ t: string; h: string; n: number }[]>(look)).map((r) => [r.t, r] as const));

  /** Sends what a door asks for, one field after the other, until it is content or nothing fits. */
  async function push(b: Browser, door: Pick<Door, "method" | "path">, wrap: (body: object) => object, first: Record<string, unknown> = {}): Promise<Answer> {
    const body = { ...first };
    const tried: Record<string, number> = {};
    for (let i = 0; ; i++) {
      await h.app.get(Cache).redis.flushdb();
      const res = (await (door.method === "get" ? b.get(door.path) : b[door.method](door.path, wrap(body)))) as unknown as Answer;
      const wrong = Object.entries(res.status === 422 ? (res.body?.errors ?? {}) : {}).map(([k, v]) => [k.replace(/^input\./, "").split(".")[0], String(v)]).filter(([k]) => k);
      const next = wrong.find(([k]) => (tried[k] ?? 0) < guesses(k, "").length + 1);
      if (!next || i > 60) return res;
      const [field, why] = next;
      const choice = guesses(field, why);
      body[field] = choice[(tried[field] = (tried[field] ?? 0) + 1) - 1] ?? choice[0];
    }
  }

  it("lets nobody see, change or refer to what belongs to another workspace", async () => {
    fake(() => ({ data: {} }));
    expect(await trap()).toBeGreaterThan(100);
    const { b } = await h.signedIn("stranger@example.com", "ADMIN");
    await b.get("/api/page-props").expect(200);
    let before = await state();
    const problems: string[] = [];
    const reached: Record<number, number> = {};

    const judge = async (name: string, res: Answer, ofTheirs: boolean) => {
      reached[res.status] = (reached[res.status] ?? 0) + 1;
      if (res.text?.includes(MARK)) problems.push(`${name}: shows it (${res.status}) ${res.text.slice(Math.max(0, res.text.indexOf(MARK) - 80), res.text.indexOf(MARK) + 40)}`);
      if (res.status === 500) problems.push(`${name}: 500`);
      if (ofTheirs && res.status < 300 && !HARMLESS.has(name)) problems.push(`${name}: accepts their number (${res.status}) ${res.text?.slice(0, 120)}`);
      const now = await state();
      for (const [table, { h: hash, n }] of now) {
        if (hash !== before.get(table)!.h) problems.push(`${name}: changed ${table}`);
        if (n > before.get(table)!.n && !NOTED.has(table) && !AS_TEXT[name]?.includes(table)) problems.push(`${name}: its own ${table} points at them`);
      }
      before = now;
    };

    for (const door of doors.filter((d) => !d.open && !OF_THE_PERSON.test(d.path))) {
      for (const path of filled(door.path)) {
        const res = await push(b, { ...door, path }, (body) => body);
        await judge(`${door.method} ${path.replaceAll(X, ":id")}`, res, path.includes(X));
      }
    }
    for (const key of registry.keys()) {
      const [engine, name] = key.split(":");
      const action = registry.get(engine, name)!;
      if (!action.via.includes("http")) continue;
      const schema = z.toJSONSchema(action.input, { io: "input", unrepresentable: "any" }) as { properties?: Record<string, unknown>; required?: string[] };
      const ids = Object.keys(schema.properties ?? {}).filter((f) => OF_ID.test(f));
      const res = await push(b, { method: "post", path: `/api/app/${engine}/run` }, (input) => ({ action: name, input }), Object.fromEntries(ids.map((f) => [f, X])));
      await judge(key, res, ids.some((f) => schema.required?.includes(f)));
    }
    const asked = await b.get("/api/page-props").set("X-Organization-Id", X);
    expect(asked.text).not.toContain(MARK);
    console.log(reached);
    expect(problems).toEqual([]);
  }, 900_000);

  it("asks everybody else to sign in, and keeps each role to its own doors", async () => {
    fake(() => ({ data: {} }));
    const { org } = await h.account("owner@example.com");
    const nobody = await h.browser();
    const people: Record<string, Browser> = { USER: (await h.signedIn("agent@example.com", "USER", org.id)).b, MANAGER: (await h.signedIn("manager@example.com", "MANAGER", org.id)).b, ADMIN: (await h.signedIn("admin@example.com", "ADMIN", org.id)).b };
    const below: Record<string, string> = { MANAGER: "USER", ADMIN: "MANAGER", SUPERADMIN: "ADMIN" };
    const send = async (b: Browser, d: Door) => {
      const path = filled(d.path)[0];
      return (await (d.method === "get" ? b.get(path) : b[d.method](path))).status;
    };
    const wrong: string[] = [];
    let kept = 0;
    for (const door of doors.filter((d) => !d.open)) {
      const at = `${door.method} ${door.path}`;
      const stranger = await send(nobody, door);
      if (stranger !== 401) wrong.push(`${at}: ${stranger} for a stranger`);
      const who = door.platform ? "ADMIN" : below[door.role ?? ""];
      if (!who) continue;
      kept++;
      const status = await send(people[who], door);
      if (status !== 403) wrong.push(`${at}: ${status} for ${who}`);
    }
    for (const key of registry.keys()) {
      const [engine, name] = key.split(":");
      const action = registry.get(engine, name)!;
      const who = below[action.role];
      if (!who || !action.via.includes("http")) continue;
      kept++;
      const res = await people[who].post(`/api/app/${engine}/run`, { action: name, input: {} });
      if (res.status !== 403 || res.body.reason_code !== "permission_denied") wrong.push(`${keyOf(action)}: ${res.status} for ${who}`);
    }
    expect(kept).toBeGreaterThan(150);
    expect(wrong).toEqual([]);
  }, 300_000);
});

const OF_ID = /(^|_)ids?$|Ids?$/;
/** Doors to the person's own account and session: going through them would sign the test out. */
const OF_THE_PERSON = /^\/api\/(auth|profile)(\/|$)/;
/** Answers with success although the number is not theirs, and nothing happens. Each one with its reason. */
const HARMLESS = new Set<string>([
  // Starter prompts belong to the platform, not to a workspace; this only counts a use.
  "post /api/prompts/:id/used",
  // What somebody else moved away or deleted meanwhile is passed over, the rest is put in order.
  "Catalog:fields.reorder", "Catalog:category.reorder",
]);
/** Notes of what was asked, which only their writer sees. */
const NOTED = new Set<string>(["activity_log", "system_events"]);

/** Fields that hold any text a person types. The number is kept there as words and leads nowhere. */
const AS_TEXT: Record<string, string[]> = {
  // The steps of the first days, and the person who was then added with these steps.
  "post /api/hr/onboarding/standard": ["business_settings"],
  "OperationsHub:add_employee": ["hr_employees"],
  // The answers of the first questions.
  "post /api/onboarding/save-scene": ["workspace_onboarding"],
  // The number a request is followed by; the conversation itself is left out when it is not ours.
  "OperationsHub:analyze_chunk": ["operations_intake", "governance_logs"],
  // The number of a place on Google.
  "GoogleScoring:setup_profile": ["google_profiles"],
};

/** What a field may want, the likeliest first. */
function guesses(field: string, why: string): unknown[] {
  const offered = [...why.matchAll(/"([\w.-]+)"/g)].map((m) => m[1]);
  if (offered.length) return offered;
  if (/ids$/i.test(field)) return [[X]];
  if (OF_ID.test(field)) return [X];
  return ["Something long enough to be a text", 1, true, "2026-12-30", "2026-12-30T10:00:00Z", "stranger@example.com", "https://example.com/x", "2026-12", "09:00", "+201001234567", "USD", "en", [X], ["x"], [{ id: X, name: "x", quantity: 1 }], { id: X }];
}

/** SQL for one column of the trap, or null to leave it out. */
function valueOf(c: { column_name: string; data_type: string; most: number | null; needed: boolean; own: boolean }): string | null {
  const text = /^(text|character varying|character)$/.test(c.data_type);
  if (c.column_name === "id" || OF_ID.test(c.column_name)) {
    if (text) return c.most !== null && c.most < X.length ? `'${X.slice(0, c.most)}'` : `'${X}'`;
    if (c.data_type === "uuid") return `'${X}'`;
  }
  if (text) return c.own ? null : `'${MARK.slice(0, c.most ?? undefined)}'`;
  if (!c.needed) return null;
  if (/int|numeric|double|real/.test(c.data_type)) return "1";
  if (c.data_type === "boolean") return "true";
  if (/^json/.test(c.data_type)) return `'{"${MARK}":"${MARK}"}'`;
  if (c.data_type === "ARRAY") return "'{}'";
  return /^time /.test(c.data_type) ? "'09:00'" : c.data_type === "uuid" ? `'${X}'` : "now()";
}

/** The addresses of one door, with their number wherever one belongs. */
function filled(path: string): string[] {
  const WORDS: Record<string, string[]> = { resource: Object.keys(RESOURCES), kind: ["documents", "files"], what: ["add", "check"], action: ["confirm"], provider: ["google"], name: ["users"], module: ["sales"], engine: ["sales"], app: ["zoho"] };
  let all = [path];
  for (const [whole, word] of path.matchAll(/:(\w+)/g)) all = all.flatMap((p) => (WORDS[word] ?? [X]).map((w) => p.replace(whole, w)));
  return all;
}
