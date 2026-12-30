import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { GOOGLE_SCOPES } from "../src/shared/google-scopes";

it("the home page names every permission we ask Google for, and no other", () => {
  const src = join(__dirname, "../src");
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts") && !f.endsWith("google-scopes.ts"));
  const asked = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(src, file), "utf8");
    for (const [, scope] of text.matchAll(/googleapis\.com\/auth\/([a-z][\w.-]*)|"((?:youtube|yt-analytics)\.[a-z]+)"/g).map((m) => [m[0], m[1] ?? m[2]])) asked.add(scope);
  }
  expect([...asked].sort()).toEqual(GOOGLE_SCOPES.map((s) => s.scope).sort());
});
