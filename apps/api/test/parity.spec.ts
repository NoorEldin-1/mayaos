import { ActionRegistry } from "../src/business/actions/registry";
import { type Harness, startApp } from "./harness";
import { AgentCatalog } from "../src/business/agent/catalog.service";
import { TOOLS } from "../src/shared/tools";
import parity from "./parity.json";

let h: Harness;
beforeAll(async () => {
  h = await startApp();
});
afterAll(() => h.app.close());

test("every action of the reference is here, pending or left out for a written reason", () => {
  const here = new Set(h.app.get(ActionRegistry).keys());
  const pending = new Set<string>(parity.pending as string[]);
  const skipped = parity.skipped as Record<string, string>;
  const missing = parity.actions.filter((k) => !here.has(k) && !pending.has(k) && !skipped[k]);
  const stale = [...pending].filter((k) => here.has(k));
  expect({ missing, stale }).toEqual({ missing: [], stale: [] });
});

describe("the tools of the agent", () => {
  const RISKS = ["read", "safe", "risky", "critical"];
  const theirs = parity.tools as Record<string, string>;

  test("every tool of the reference has its name here, and its action is here or pending", () => {
    const here = new Set(h.app.get(ActionRegistry).keys());
    // They come with the builder of websites, which the list of actions does not name.
    const later = new Set<string>([...(parity.pending as string[]), "Website:build", "Website:publish"]);
    expect(Object.keys(TOOLS).filter((id) => !id.startsWith("step.")).sort()).toEqual(Object.keys(theirs).sort());
    expect(Object.entries(TOOLS).filter(([, t]) => !t.client && !here.has(t.action!) && !later.has(t.action!)).map(([id, t]) => `${id} ${t.action}`)).toEqual([]);
  });

  test("none is treated with less care than in the reference, and looking up asks nobody", () => {
    const catalog = h.app.get(AgentCatalog);
    // They only write a text for the person who asked. The agent has to read it to pass it on.
    const drafts = ["automations.ai_build_flow", "support.suggest_reply", "time.daily_plan"];
    const wrong: string[] = [];
    for (const [id, risk] of Object.entries(theirs)) {
      const tool = catalog.get(id);
      if (!tool || tool.client) continue;
      const input = Object.fromEntries(tool.needs.map((k) => [k, "x"]));
      const ours = tool.looks(input) || tool.looks({}) ? "read" : tool.risk;
      if (drafts.includes(id) && ours === "read") continue;
      if (risk === "read" ? ours !== "read" : RISKS.indexOf(ours) < RISKS.indexOf(risk)) wrong.push(`${id}: ${ours}, there ${risk}`);
    }
    expect(wrong).toEqual([]);
  });

  test("the input of every one can be explained to the model", () => {
    const catalog = h.app.get(AgentCatalog);
    const known = Object.keys(theirs).map((id) => catalog.get(id)).filter((t) => t !== null);
    expect(known.length).toBeGreaterThan(130);
    for (const tool of known) {
      const said = catalog.help(tool);
      expect([tool.id, said.length > 0]).toEqual([tool.id, true]);
      for (const need of tool.needs) expect([tool.id, said]).toEqual([tool.id, expect.stringContaining(need)]);
      expect([tool.id, /api_key|access_token|webhook_url/.test(said)]).toEqual([tool.id, false]);
    }
    const about = catalog.overview(known);
    for (const words of ["SYSTEM YOU OPERATE", "Finance (", "Sales (", "Integrations & connectors ("]) expect(about).toContain(words);
    expect(catalog.overview([])).toBe("");
    expect(catalog.overview(known.filter((t) => t.client))).toBe("");
  });
});
