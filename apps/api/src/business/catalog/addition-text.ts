/** Reads an add-on written as words: "screen guard 25 SAR" is a name and a price. One rule for the form, the file and the search. */
const CURRENCY = String.raw`(?:ريال|ريالا?ت?|ر\.?\s?س|SAR|SR|﷼|جنيهات|جنيه|ج\.?\s?م|درهم|دينار|دولار|يورو|EGP|AED|KWD|QAR|BHD|OMR|JOD|USD|EUR|GBP|\$|€|£)`;

const tidy = (raw: string | null | undefined): string =>
  (raw ?? "").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/[\s\u00a0]+/gu, " ").trim();

/** Two spellings of one add-on: without capitals, without spaces too many, and without the Arabic "the". */
export const additionKey = (name: string): string =>
  tidy(name).toLowerCase().split(" ").filter(Boolean).map((w) => (w.startsWith("ال") && [...w].length >= 5 ? w.slice(2) : w)).join(" ");

const pair = (name: string, price: string): { name: string; price: number } | null => {
  const clean = name.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, "");
  return clean ? { name: clean, price: Math.round(Number(price.replace(",", ".")) * 100) / 100 } : null;
};

/** Null when it is not an add-on: never a guess, and never a price of zero. */
export function parseAddition(raw: string | null | undefined): { name: string; price: number } | null {
  const value = tidy(raw);
  if (!value) return null;
  const after = new RegExp(String.raw`^(.*?)\s*(\d+(?:[.,]\d+)?)\s*${CURRENCY}\s*$`, "iu").exec(value);
  if (after) return pair(after[1], after[2]);
  const before = new RegExp(String.raw`^\s*${CURRENCY}?\s*(\d+(?:[.,]\d+)?)\s*${CURRENCY}?\s+(\S.*)$`, "iu").exec(value);
  return before ? pair(before[2], before[1]) : null;
}
