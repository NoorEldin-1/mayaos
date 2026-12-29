import { extname, join } from "path";
import sharp from "sharp";
import { Worker } from "worker_threads";
import { humanReason } from "../../ai/failures";
import type { AiCallMeta, AiSpine } from "../../ai/spine.service";

export type Kind = "text" | "pdf" | "excel" | "word" | "image" | "audio" | "video";
const KINDS: Record<Kind, readonly string[]> = {
  pdf: ["pdf"], excel: ["xlsx", "xls", "xlsm", "ods"], word: ["docx", "doc", "odt"], text: ["txt", "md", "csv", "rtf"], image: ["png", "jpg", "jpeg", "webp", "gif"],
  audio: ["mp3", "wav", "m4a", "ogg", "aac", "flac"], video: ["mp4", "mov", "webm"],
};
export const EXTENSIONS = Object.values(KINDS).flat();
export const extensionOf = (name: string): string => extname(name).slice(1).toLowerCase();
export const kindOf = (ext: string): Kind | null => (Object.keys(KINDS) as Kind[]).find((kind) => KINDS[kind].includes(ext)) ?? null;

const ZIP = ["xlsx", "xlsm", "ods", "docx", "odt"];
/** The first bytes tell what a file really is; its name is only what somebody typed. */
export function looksLike(ext: string, b: Buffer): boolean {
  const start = b.subarray(0, 16).toString("latin1");
  if (ZIP.includes(ext)) return start.startsWith("PK\x03\x04");
  if (ext === "xls" || ext === "doc") return start.startsWith("\xd0\xcf\x11\xe0") || start.startsWith("PK\x03\x04");
  if (ext === "pdf") return b.subarray(0, 1024).includes("%PDF-");
  if (ext === "png") return start.startsWith("\x89PNG");
  if (ext === "jpg" || ext === "jpeg") return start.startsWith("\xff\xd8\xff");
  if (ext === "gif") return start.startsWith("GIF8");
  if (ext === "webp" || ext === "wav") return start.startsWith("RIFF") && start.slice(8, 12) === (ext === "wav" ? "WAVE" : "WEBP");
  if (ext === "ogg") return start.startsWith("OggS");
  if (ext === "flac") return start.startsWith("fLaC");
  if (ext === "webm") return start.startsWith("\x1a\x45\xdf\xa3");
  if (["m4a", "mp4", "mov"].includes(ext)) return ["ftyp", "moov", "mdat", "wide", "free"].includes(start.slice(4, 8));
  if (ext === "mp3" || ext === "aac") return start.startsWith("ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  if (ext === "rtf") return start.startsWith("{\\rtf");
  // Plain text: a program or a picture holds zeros, unless it is UTF-16 and says so.
  return /^(\xff\xfe|\xfe\xff)/.test(start) || !b.subarray(0, 8192).includes(0);
}

const SECONDS = 120;
/** The message of a file that cannot be read is shown to the person who uploaded it. */
export class Unreadable extends Error {}

export async function extract(kind: Kind, name: string, bytes: Buffer, ai: AiSpine, meta: AiCallMeta): Promise<string> {
  const ext = extensionOf(name);
  if (kind === "text") return ext === "rtf" ? fromRtf(bytes.toString("latin1")) : decode(bytes);
  if (kind === "pdf" || kind === "excel" || kind === "word") return inThread(kind, ext, bytes);
  const text = kind === "image" ? await ai.ocr(meta, await small(bytes)) : await ai.transcribe(meta, bytes, `file.${ext === "mov" ? "mp4" : ext}`);
  // Nothing to read is an answer; a service that did not work is not.
  if (text === null && meta.failure && meta.failure.code !== "empty_response") throw new Unreadable(`This file could not be read: ${humanReason(meta.failure.code)}.`);
  return text ?? "";
}

export function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // What Excel and Notepad on an Arabic Windows write.
    return new TextDecoder("windows-1256").decode(bytes);
  }
}

/** Letters and line breaks of a rich text file, without its fonts, colours and pictures. */
export function fromRtf(source: string): string {
  const page = /\\ansicpg(\d+)/.exec(source)?.[1] ?? "1252";
  let decoder = new TextDecoder("windows-1252");
  try {
    decoder = new TextDecoder(`windows-${page}`);
  } catch {
    // A code page nobody knows: the letters without accents are still right.
  }
  let out = "";
  const hidden: boolean[] = [false];
  let skip = 0;
  for (const [token, brace, word, number, hex, symbol] of source.matchAll(/([{}])|\\([a-z]+)(-?\d+)? ?|\\'([\da-f]{2})|\\([^a-z\d])|[^\\{}]/gi)) {
    if (brace === "{") hidden.push(hidden.at(-1)!);
    else if (brace === "}") {
      if (hidden.length > 1) hidden.pop();
    } else if (/^(fonttbl|colortbl|stylesheet|info|pict|header|footer|object)$/.test(word ?? "") || symbol === "*") hidden[hidden.length - 1] = true;
    else if (hidden.at(-1)) continue;
    else if (word === "u") {
      out += String.fromCharCode(Number(number) & 0xffff);
      // One letter for older programs follows.
      skip = 1;
    } else if (word) out += /^(par|line|sect|page|row)$/.test(word) ? "\n" : /^(tab|cell)$/.test(word) ? "\t" : "";
    else if (skip) skip--;
    else if (hex) out += decoder.decode(Uint8Array.of(parseInt(hex, 16)));
    else if (symbol) out += symbol === "~" ? " " : /[\\{}]/.test(symbol) ? symbol : "";
    else if (!/[\r\n]/.test(token)) out += token;
  }
  return out.trim();
}

/** A photo of a phone is far larger than reading it needs. */
async function small(bytes: Buffer): Promise<Buffer> {
  return sharp(bytes).rotate().resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer().catch(() => {
    throw new Unreadable("This file is damaged or is not what its name says.");
  });
}

function inThread(kind: Kind, ext: string, bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const thread = new Worker(join(process.cwd(), "workers", "read-document.mjs"), { workerData: { kind, ext, bytes: new Uint8Array(bytes) }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    const end = (work: () => void) => {
      clearTimeout(timer);
      thread.removeAllListeners();
      // A thread that is stopped half way may still complain.
      thread.on("error", () => undefined);
      void thread.terminate();
      work();
    };
    const timer = setTimeout(() => end(() => reject(new Unreadable("This file took too long to read. Split it into smaller files."))), SECONDS * 1000);
    thread.once("message", (m: { text?: string; error?: string }) => end(() => (m.error ? reject(new Unreadable(m.error)) : resolve(m.text ?? ""))));
    thread.once("error", () => end(() => reject(new Unreadable("This file is too large to read. Split it into smaller files."))));
    thread.once("exit", () => end(() => reject(new Unreadable("This file is damaged or is not what its name says."))));
  });
}
