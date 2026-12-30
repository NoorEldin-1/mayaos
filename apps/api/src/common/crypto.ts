import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";

/**
 * Reads and writes the same format as Laravel's Crypt::encryptString (AES-256-CBC + HMAC),
 * so encrypted columns imported from the old database stay readable with the same APP_KEY.
 */
function appKey(): Buffer {
  const raw = process.env.APP_KEY ?? "";
  const key = raw.startsWith("base64:") ? Buffer.from(raw.slice(7), "base64") : Buffer.from(raw);
  if (key.length !== 32) throw new Error("APP_KEY must be a 32-byte key (base64:...)");
  return key;
}

export function encryptString(value: string): string {
  const key = appKey();
  const ivRaw = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", key, ivRaw);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]).toString("base64");
  const iv = ivRaw.toString("base64");
  const mac = createHmac("sha256", key).update(iv + encrypted).digest("hex");
  return Buffer.from(JSON.stringify({ iv, value: encrypted, mac, tag: "" })).toString("base64");
}

export function decryptString(payload: string): string {
  const key = appKey();
  const { iv, value, mac } = JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
  const expected = createHmac("sha256", key).update(iv + value).digest("hex");
  if (typeof mac !== "string" || !safeEqual(expected, mac)) throw new Error("The MAC is invalid.");
  const decipher = createDecipheriv("aes-256-cbc", key, Buffer.from(iv, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value, "base64")), decipher.final()]).toString("utf8");
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A mark only this server can make. */
export const hmac = (value: string): string => createHmac("sha256", appKey()).update(value).digest("hex");

export const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");

export function randomString(length: number, alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"): string {
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** 25-character id starting with "c", as used by integrations and posts. */
export function cuid(): string {
  return ("c" + Date.now().toString(36).padStart(8, "0") + randomString(16, "abcdefghijklmnopqrstuvwxyz0123456789")).slice(0, 25);
}
