/** The first JSON object or list in an answer, even inside a fence or a sentence, with stray commas, or cut off in the middle. */
export function extractJson(answer: string): unknown {
  let text = answer.trim();
  if (text.startsWith("```")) text = text.replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
  const block = /(\{[\s\S]*\}|\[[\s\S]*\])/.exec(text)?.[1];
  const start = text.search(/[{[]/);
  const raw = block ?? (start < 0 ? null : text.slice(start));
  const tidy = raw === null ? null : withoutStrayCommas(raw);
  // A cut answer can hold a closing bracket early on, so the whole rest is tried as well.
  for (const attempt of [text, block, tidy, tidy && closed(tidy), start < 0 ? null : closed(withoutStrayCommas(text.slice(start)))]) {
    if (!attempt) continue;
    try {
      const value: unknown = JSON.parse(attempt);
      if (value !== null && typeof value === "object") return value;
    } catch {
      // The next, looser reading may still work.
    }
  }
  return null;
}

/** Walks the text and says for each letter whether it is part of a string. */
function* letters(text: string): Generator<{ c: string; i: number; quoted: boolean }> {
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const inside = quoted;
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    yield { c, i, quoted: inside };
  }
}

function withoutStrayCommas(text: string): string {
  let out = "";
  for (const { c, i, quoted } of letters(text)) if (quoted || c !== "," || !/^\s*[}\]]/.test(text.slice(i + 1, i + 200))) out += c;
  return out;
}

/** Null when nothing was left open. */
function closed(text: string): string | null {
  const open: string[] = [];
  let quotes = 0;
  let escaped = false;
  for (const { c, quoted } of letters(text)) {
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quotes++;
    } else if (c === '"') quotes++;
    else if (c === "{" || c === "[") open.push(c);
    else if (c === "}" || c === "]") open.pop();
  }
  const inString = quotes % 2 === 1;
  if (!inString && !open.length) return null;
  const end = (inString ? `${escaped ? text.slice(0, -1) : text}"` : text.trimEnd())
    .replace(/,\s*$/, "").replace(/"(?:[^"\\]|\\.)*"\s*:\s*$/, "").trimEnd().replace(/,\s*$/, "");
  return end + open.reverse().map((c) => (c === "{" ? "}" : "]")).join("");
}
