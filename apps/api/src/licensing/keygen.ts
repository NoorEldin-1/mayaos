import { randomInt } from "crypto";
import { sha256 } from "../common/crypto";
import { LICENSING } from "./config";

/** Without I, L, O and U: a key read on the phone cannot be written down wrong. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const LENGTH = 16;

const checkOf = (body: string): string => ALPHABET[[...body].reduce((sum, c) => sum + ALPHABET.indexOf(c), 0) % ALPHABET.length];

/** MAYA-XXXX-XXXX-XXXX-XXXY, where the last letter follows from the others. */
export function newKey(): string {
  const body = Array.from({ length: LENGTH - 1 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return [LICENSING.keyPrefix(), ...(body + checkOf(body)).match(/.{4}/g)!].join("-");
}
export const normalKey = (key: string): string => key.toUpperCase().replace(/[^A-Z0-9-]/g, "");
export const keyHash = (key: string): string => sha256(normalKey(key));
/** Enough to tell keys apart in a list, and no more. */
export const prefixOf = (key: string): string => normalKey(key).slice(0, LICENSING.keyPrefix().length + 5);

/** Finds slips of the finger without asking the database. */
export function looksValid(key: string): boolean {
  const code = key.toUpperCase().split("").filter((c) => ALPHABET.includes(c)).slice(-LENGTH).join("");
  return code.length === LENGTH && checkOf(code.slice(0, -1)) === code.at(-1);
}
