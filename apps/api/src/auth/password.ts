import { createHash } from "crypto";
import { z } from "zod";
import { invalid } from "../common/http";

/** One rule for every place a password is chosen. The screens show the same list. */
export function weakness(password: string): string | null {
  if (password.length < 12) return "The password field must be at least 12 characters.";
  if (!/\p{Ll}/u.test(password) || !/\p{Lu}/u.test(password)) return "The password field must contain at least one uppercase and one lowercase letter.";
  if (!/\p{N}/u.test(password)) return "The password field must contain at least one number.";
  if (!/[\p{Z}\p{S}\p{P}]/u.test(password)) return "The password field must contain at least one symbol.";
  return null;
}

export const strongPassword = z
  .string({ error: "The password field is required." })
  .max(200, "The password field must not be greater than 200 characters.")
  .superRefine((value, ctx) => {
    const message = value === "" ? "The password field is required." : weakness(value);
    if (message) ctx.addIssue({ code: "custom", message });
  });

/**
 * Asks the public list of leaked passwords. Only the first five characters of a hash leave the server,
 * and when the list does not answer the password is accepted.
 */
export async function refuseLeaked(password: string): Promise<void> {
  if (process.env.NODE_ENV !== "production" || process.env.PASSWORD_BREACH_CHECK === "false") return;
  const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
  let lines: string[];
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { "Add-Padding": "true" }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) return;
    lines = (await res.text()).split(/\r?\n/);
  } catch {
    return;
  }
  // Padding lines have a count of 0.
  if (lines.some((line) => line.startsWith(`${hash.slice(5)}:`) && Number(line.split(":")[1]) > 0)) {
    throw invalid({ password: "The given password has appeared in a data leak. Please choose a different password." });
  }
}
