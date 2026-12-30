import type { HubSettings } from "./settings";

const CREDENTIALS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/, // OpenAI and those who copied its form
  /\bAKIA[0-9A-Z]{16}\b/, // AWS
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bghp_[A-Za-z0-9]{20,}\b/, // GitHub
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, // Slack
];

/** The last look at a text before a customer gets it. Says what is wrong with it, or null. */
export function blockedBy(text: string, settings: Pick<HubSettings, "blocked_reply_patterns" | "max_reply_chars">): "credit_card" | "ssn" | "credential" | "blocked_pattern" | "too_long" | null {
  if (!text.trim()) return null;
  const plain = latinDigits(text);
  if ((plain.match(/\b(?:\d[ -]?){12,18}\d\b/g) ?? []).some((n) => isCard(n.replace(/\D/g, "")))) return "credit_card";
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(plain)) return "ssn";
  if (CREDENTIALS.some((p) => p.test(text))) return "credential";
  const low = text.toLowerCase();
  const own = Array.isArray(settings.blocked_reply_patterns) ? settings.blocked_reply_patterns.map((p) => String(p).trim().toLowerCase()).filter(Boolean) : [];
  if (own.some((p) => low.includes(p))) return "blocked_pattern";
  return [...text].length > (settings.max_reply_chars || 4000) ? "too_long" : null;
}

/** A card number written in Arabic digits is still a card number. */
const latinDigits = (text: string): string => text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) & 0xf));

/** Luhn: every second digit from the end counts double. */
function isCard(digits: string): boolean {
  if (digits.length < 13) return false;
  const sum = [...digits].reverse().reduce((s, d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    return s + (n > 9 ? n - 9 : n);
  }, 0);
  return sum % 10 === 0;
}
