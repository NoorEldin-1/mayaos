/** The comparable form of an email or a phone number. The table fills its own columns by the same rules (see the migration one_customer). */

const TAIL = 9;
/** Below this it is a short code or an extension, not somebody's number. */
const MIN_DIGITS = 8;

export const emailKey = (raw: string | null | undefined): string | null => raw?.trim().toLowerCase() || null;

export function phoneKey(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/[^0-9]/g, "");
  return digits || null;
}

/** The last nine digits: finds candidates through an index, never decides alone. */
export function phoneTail(raw: string | null | undefined): string | null {
  const digits = phoneKey(raw);
  return digits && digits.length >= MIN_DIGITS ? digits.slice(-TAIL) : null;
}

/**
 * The same number, with or without the code of its country. A local 0 in front is a known miss: dropping it
 * would also match a number of another country, and showing one customer the file of another cannot be undone.
 */
export function phoneMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [phoneKey(a), phoneKey(b)];
  if (!x || !y || x.length < MIN_DIGITS || y.length < MIN_DIGITS) return false;
  return x.endsWith(y) || y.endsWith(x);
}
