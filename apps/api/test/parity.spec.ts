import { ActionRegistry } from "../src/business/actions/registry";
import { type Harness, startApp } from "./harness";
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
