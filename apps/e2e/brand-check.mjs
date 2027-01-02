// Fails when an old colour, an old logo or a native control comes back. A line that must stay says "brand-ok" and why.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../web/src", import.meta.url));
const OLD = /#(e81c8c|f5921e|ee4ba6|c90e75|f383c2|ea6e0a|16a34a|e5484d|0c8ce9|0ea5a5)\b|autoaimagix-mark|kha-marketing\.maya-os\.com/i;
const NATIVE = /<select\b|<input\b(?:=>|[^>])*?\stype="(date|time|datetime-local|month|week|checkbox|radio|color|range|number)"|(?<![\w.$])(window\.)?(confirm|alert|prompt)\((?!\?)/g;
// Arbitrary utility colours of other brands: states must use the tokens.
const LOUD = /\b(bg|text|border|ring|from|to|via)-(red|green|blue|emerald|violet|purple|indigo|sky|teal|cyan|amber|rose|fuchsia|lime|orange|yellow|pink)-\d{2,3}\b/;
const bad = [];
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).forEach((f) => {
  const path = join(dir, f.name);
  if (f.isDirectory()) return walk(path);
  if (!/\.(tsx?|scss)$/.test(f.name)) return;
  const text = readFileSync(path, "utf8");
  // A tag may take many lines, so this one reads the whole file.
  if (!path.replaceAll("\\", "/").includes("Components/Controls"))
    for (const m of text.matchAll(NATIVE)) if (!/function (confirm|alert|prompt)|const (confirm|alert|prompt) =/.test(text)) bad.push(`native control: ${path.slice(ROOT.length)}:${text.slice(0, m.index).split("\n").length} ${m[0].slice(0, 80)}`);
  text.split("\n").forEach((line, i) => {
    for (const [name, rule] of [["old brand", OLD], ["loud colour", LOUD]])
      if (rule.test(line) && !line.includes("brand-ok")) bad.push(`${name}: ${path.slice(ROOT.length)}:${i + 1} ${line.trim().slice(0, 120)}`);
  });
});
walk(ROOT);
bad.forEach((b) => console.log(`PROBLEM ${b}`));
process.exit(bad.length ? 1 : 0);
