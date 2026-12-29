import { Injectable } from "@nestjs/common";
import type { users } from "@prisma/client";
import { createHmac, randomBytes } from "crypto";
import { toDataURL } from "qrcode";
import { decryptString, encryptString, randomString, safeEqual } from "../common/crypto";
import { Db } from "../common/db";
import { abortIf, invalid } from "../common/http";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const CODES = 8;
const ISSUER = "MayaOS";
export const WRONG_CODE = "The provided two-factor code was invalid.";

export function toBase32(bytes: Buffer): string {
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((five) => ALPHABET[Number.parseInt(five.padEnd(5, "0"), 2)]).join("");
}

export function fromBase32(text: string): Buffer {
  const bits = [...text].map((c) => ALPHABET.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** RFC 4226. */
export function hotp(key: Buffer, counter: number, digits = 6): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", key).update(message).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (ms: number): number => Math.floor(ms / 1000 / STEP_SECONDS);

/** RFC 6238: the half minute this code belongs to. A clock may be one step early or late. */
export function stepOf(secret: string, code: string, now = Date.now()): number | null {
  const key = fromBase32(secret);
  for (const step of [stepAt(now), stepAt(now) - 1, stepAt(now) + 1]) if (safeEqual(hotp(key, step), code)) return step;
  return null;
}

export interface Answer {
  code?: string | null;
  recovery_code?: string | null;
}

/** The second step at sign-in: a code from an app on the phone, or one of eight codes kept for a lost phone. */
@Injectable()
export class TwoFactorService {
  constructor(private readonly db: Db) {}

  enabled(user: Pick<users, "two_factor_secret" | "two_factor_confirmed_at">): boolean {
    return Boolean(user.two_factor_secret && user.two_factor_confirmed_at);
  }

  /** The picture and the key for the phone. Asking again before finishing shows the same ones. */
  async start(user: users): Promise<{ qr: string; key: string }> {
    abortIf(this.enabled(user), 422, "Two-factor authentication is already on.");
    const key = user.two_factor_secret ? decryptString(user.two_factor_secret) : toBase32(randomBytes(20));
    if (!user.two_factor_secret) await this.db.users.update({ where: { id: user.id }, data: { two_factor_secret: encryptString(key), two_factor_last_step: null } });
    const uri = `otpauth://totp/${encodeURIComponent(`${ISSUER}:${user.email}`)}?${new URLSearchParams({ secret: key, issuer: ISSUER, algorithm: "SHA1", digits: "6", period: String(STEP_SECONDS) })}`;
    return { key, qr: await toDataURL(uri, { margin: 1, width: 240 }) };
  }

  /** Turned on only after the phone gave a right code, or a badly scanned picture would lock the person out. */
  async confirm(user: users, code: string): Promise<string[]> {
    abortIf(this.enabled(user), 422, "Two-factor authentication is already on.");
    abortIf(!user.two_factor_secret, 422, "Start the setup first.");
    if (!(await this.useCode(user, code))) throw invalid({ code: WRONG_CODE });
    const codes = newCodes();
    await this.db.users.update({ where: { id: user.id }, data: { two_factor_confirmed_at: new Date(), two_factor_recovery_codes: seal(codes) } });
    return codes;
  }

  codes(user: users): string[] {
    return user.two_factor_recovery_codes ? (JSON.parse(decryptString(user.two_factor_recovery_codes)) as string[]) : [];
  }

  async renewCodes(user: users): Promise<string[]> {
    const codes = newCodes();
    await this.db.users.update({ where: { id: user.id }, data: { two_factor_recovery_codes: seal(codes) } });
    return codes;
  }

  async disable(user: users): Promise<void> {
    await this.db.users.update({ where: { id: user.id }, data: { two_factor_secret: null, two_factor_recovery_codes: null, two_factor_confirmed_at: null, two_factor_last_step: null } });
  }

  /** A recovery code wins when both are given. */
  async check(user: users, { code, recovery_code }: Answer): Promise<boolean> {
    if (!this.enabled(user)) return false;
    if (recovery_code) return this.useRecoveryCode(user, recovery_code);
    return code ? this.useCode(user, code) : false;
  }

  /** Each code works once, even when it is sent twice at the same moment. */
  private async useCode(user: users, code: string): Promise<boolean> {
    const step = stepOf(decryptString(user.two_factor_secret!), code.replace(/\s/g, ""));
    if (step === null) return false;
    const { count } = await this.db.users.updateMany({
      where: { id: user.id, two_factor_secret: user.two_factor_secret, OR: [{ two_factor_last_step: null }, { two_factor_last_step: { lt: step } }] },
      data: { two_factor_last_step: step },
    });
    return count === 1;
  }

  /** The used code is replaced by a new one, so there are always eight. */
  private async useRecoveryCode(user: users, given: string): Promise<boolean> {
    const codes = this.codes(user);
    const used = codes.findIndex((c) => safeEqual(c, given.trim()));
    if (used < 0) return false;
    codes[used] = newCode();
    const { count } = await this.db.users.updateMany({ where: { id: user.id, two_factor_recovery_codes: user.two_factor_recovery_codes }, data: { two_factor_recovery_codes: seal(codes) } });
    return count === 1;
  }
}

const newCode = (): string => `${randomString(10)}-${randomString(10)}`;
const newCodes = (): string[] => Array.from({ length: CODES }, newCode);
const seal = (codes: string[]): string => encryptString(JSON.stringify(codes));
