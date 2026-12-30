import { execFile } from "child_process";
import { createWriteStream } from "fs";
import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, unlink } from "fs/promises";
import { tmpdir } from "os";
import { basename, join } from "path";
import { Readable, Transform } from "stream";
import { pipeline } from "stream/promises";
import { cuid } from "../../common/crypto";
import { publicAddress } from "../../common/ssrf";
import { bearer } from "../../integrations/meta/graph";
import { uploadsDir } from "../../media/media.service";
import { looksLike } from "../knowledge/reader";

const MB = 1024 * 1024;
export const MAX_RECORDING = 500 * MB;
/** A provider sends the picture as well. */
const MAX_FETCHED = 2048 * MB;
/** Small enough to go to the AI as it is. Its own limit is 25 MB, and for a long meeting far less than that is safer. */
const AS_IT_IS = 5 * MB;
const AI_LIMIT = 24 * MB;
const PART_SECONDS = 20 * 60;
/** 32 kbit/s: speech stays clear, and the size of a part tells its length. */
const BYTES_PER_MINUTE = (32_000 / 8) * 60;
const DOLLARS_PER_MINUTE = 0.006;
const MINUTE = 60_000;

/** Where the token of a provider may be sent. */
const PROVIDERS = ["zoom.us", "googleapis.com", "google.com"];
const HOPS = 5;

const TYPES: Record<string, string> = { webm: "audio/webm", mp4: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", mp3: "audio/mpeg" };
export const typeOfRecording = (path: string): string => TYPES[path.split(".").at(-1) ?? ""] ?? "application/octet-stream";

/** Outside the public folder: nobody reaches these files by an address. */
export const recordingFile = (path: string): string => join(uploadsDir(), "meetings", basename(path));

/** Puts a stream into a new file of ours; its name comes back. */
export async function keepStream(stream: Readable, max = MAX_FETCHED): Promise<string> {
  const name = cuid();
  await mkdir(join(uploadsDir(), "meetings"), { recursive: true });
  let size = 0;
  const limit = new Transform({ transform: (chunk: Buffer, _encoding, done) => done((size += chunk.length) > max ? new Error("The recording is too large.") : null, chunk) });
  try {
    await pipeline(stream, limit, createWriteStream(recordingFile(name)));
  } catch (e) {
    await dropRecording(name);
    throw e;
  }
  return name;
}

export async function dropRecording(path: string | null): Promise<void> {
  if (path) await unlink(recordingFile(path)).catch(() => undefined);
}

/** What a file really is, or null for one that holds no sound we can read. */
export async function kindOfRecording(path: string): Promise<string | null> {
  const file = await open(recordingFile(path)).catch(() => null);
  if (!file) return null;
  const head = Buffer.alloc(1024);
  const { bytesRead } = await file.read(head, 0, head.length, 0).finally(() => file.close());
  return bytesRead ? (Object.keys(TYPES).find((ext) => looksLike(ext, head.subarray(0, bytesRead))) ?? null) : null;
}

/**
 * Brings a recording from its provider. The address came from outside, so the token goes only to a provider we know;
 * where that sends us must be a public address, and gets no token.
 */
export async function fetchRecording(address: string, token: string | null): Promise<string | null> {
  if (!token) return null;
  let url = secure(address);
  if (!url || !PROVIDERS.some((p) => url!.hostname === p || url!.hostname.endsWith(`.${p}`))) return null;
  let res = await ask(url, bearer(token));
  for (let i = 0; i < HOPS && res.status >= 300 && res.status < 400; i++) {
    await res.body?.cancel();
    const next = secure(new URL(res.headers.get("location") ?? "", url).href);
    if (!next || !(await publicAddress(next.hostname.replace(/^\[|\]$/g, "")))) return null;
    url = next;
    res = await ask(url);
  }
  if (!res.ok || !res.body) return null;
  return keepStream(Readable.fromWeb(res.body as never));
}

const ask = (url: URL, headers = {}): Promise<Response> => fetch(url.href, { headers, redirect: "manual", signal: AbortSignal.timeout(30 * MINUTE) });
function secure(address: string): URL | null {
  try {
    const url = new URL(address);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export interface Part {
  bytes: Buffer;
  name: string;
  cost?: number;
}

/** The sound in parts the AI can take, one at a time. A long recording is made smaller first, and loses its picture. */
export async function* partsOf(path: string, ext: string): AsyncGenerator<Part> {
  const file = recordingFile(path);
  const { size } = await stat(file);
  if (size > AS_IT_IS) {
    const dir = await mkdtemp(join(tmpdir(), "meeting-"));
    try {
      if (await split(file, dir, size > AI_LIMIT)) {
        for (const name of (await readdir(dir)).sort()) {
          const bytes = await readFile(join(dir, name));
          yield { bytes, name, cost: (bytes.length / BYTES_PER_MINUTE) * DOLLARS_PER_MINUTE };
        }
        return;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  yield { bytes: await readFile(file), name: `audio.${ext}` };
}

/** False when the program that cuts is not on this machine and the file may go as it is. */
function split(file: string, dir: string, needed: boolean): Promise<boolean> {
  const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k", "-f", "segment", "-segment_time", String(PART_SECONDS), join(dir, "%03d.mp3")];
  return new Promise((resolve, reject) => {
    execFile(process.env.FFMPEG_PATH || "ffmpeg", args, { timeout: 30 * MINUTE }, (error) => {
      if (!error) resolve(true);
      else if ((error as NodeJS.ErrnoException).code === "ENOENT" && !needed) resolve(false);
      else reject(new Error(`The recording could not be read: ${error.message.slice(0, 300)}`));
    });
  });
}
