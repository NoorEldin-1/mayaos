// Reads the text of one uploaded document. It runs in a thread of its own, so that a broken or hostile file
// can be stopped after a while and does not hold up publishing, messages and the rest of the work.
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";

const require = createRequire(import.meta.url);
const { kind, ext, bytes } = workerData;
const data = Buffer.from(bytes);
/** A small file can unpack to more than the server has. */
const MAX_UNPACKED = 200 * 1024 * 1024;

function checkSize(zip) {
  let total = 0;
  for (let at = zip.indexOf("PK\x01\x02", 0, "latin1"); at >= 0 && at + 46 <= zip.length; at = zip.indexOf("PK\x01\x02", at + 46, "latin1")) total += zip.readUInt32LE(at + 24);
  if (total > MAX_UNPACKED) throw new Error("This file is too large once it is unpacked.");
}

async function pdf() {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const document = await getDocumentProxy(new Uint8Array(data), { maxImageSize: 16_777_216, verbosity: 0 });
  return (await extractText(document)).text.join("\n\n");
}

function sheets() {
  const XLSX = require("xlsx");
  const book = XLSX.read(data, { type: "buffer", dense: true, cellFormula: false, cellHTML: false });
  return book.SheetNames.flatMap((name) => {
    const rows = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false, defval: "", blankrows: false });
    return [`# ${name}`, ...rows.map((row) => row.map((cell) => String(cell).trim()).filter(Boolean).join(" | ")).filter(Boolean)];
  });
}

const ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
function openDocument() {
  const { CFB } = require("xlsx");
  const entry = CFB.find(CFB.read(data, { type: "buffer" }), "content.xml");
  if (!entry) throw new Error("This is not a readable document.");
  return Buffer.from(entry.content).toString("utf8")
    .replace(/<text:(tab|s)\b[^>]*\/>/g, " ").replace(/<text:line-break\/>|<\/text:(p|h)>/g, "\n").replace(/<[^>]+>/g, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, n, hex, name) => (n || hex ? String.fromCodePoint(n ? Number(n) : parseInt(hex, 16)) : (ENTITIES[name] ?? all)));
}

async function word() {
  if (ext === "odt") return openDocument();
  const WordExtractor = require("word-extractor");
  const doc = await new WordExtractor().extract(data);
  return [doc.getBody(), doc.getTextboxes({ includeHeadersAndFooters: false }), doc.getFootnotes(), doc.getEndnotes()].filter((t) => t?.trim()).join("\n");
}

try {
  if (data.subarray(0, 2).toString("latin1") === "PK") checkSize(data);
  const text = kind === "pdf" ? await pdf() : kind === "excel" ? sheets() : await word();
  // A sheet without a single cell leaves only its name.
  parentPort.postMessage({ text: Array.isArray(text) ? (text.some((line) => !line.startsWith("# ")) ? text.join("\n") : "") : text });
} catch (e) {
  parentPort.postMessage({ error: e?.name === "PasswordException" || /password/i.test(e?.message) ? "This file is protected with a password." : /too large/.test(e?.message) ? e.message : "This file is damaged or is not what its name says." });
}
