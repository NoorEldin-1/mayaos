/** Numbers the AI wrote, held against the numbers it was given. */
interface Said { value: number; within: number; percent: boolean; scaled: boolean }

const ARABIC = "٠١٢٣٤٥٦٧٨٩";
const plain = (text: string): string => text.replace(/[٠-٩]/g, (d) => String(ARABIC.indexOf(d))).replace(/٫/g, ".").replace(/(\d)[,٬](?=\d{3}(?!\d))/g, "$1");
const TIMES: Record<string, number> = { k: 1e3, thousand: 1e3, "ألف": 1e3, "الف": 1e3, "آلاف": 1e3, m: 1e6, million: 1e6, "مليون": 1e6 };
const NUMBER = /(\d+(?:\.\d+)?)(?:\s*(k|m|thousand|million|ألف|الف|آلاف|مليون)(?!\p{L}))?(\s*[%٪])?/giu;

function numbersIn(text: string): Said[] {
  return [...plain(text).matchAll(NUMBER)].map(([, digits, unit, percent]) => {
    const times = TIMES[unit?.toLowerCase() ?? ""] ?? 1;
    // "1.2k" stands for anything that rounds to it.
    return { value: Number(digits) * times, within: 0.5 * times * 10 ** -(digits.split(".")[1]?.length ?? 0), percent: Boolean(percent), scaled: times > 1 };
  });
}

function known(data: unknown, into: number[] = []): number[] {
  if (typeof data === "number") into.push(Math.abs(data));
  else if (typeof data === "string") into.push(...numbersIn(data).map((n) => n.value));
  else if (data && typeof data === "object") for (const v of Object.values(data)) known(v, into);
  return into;
}

/** Small counts are how people talk ("the first 3 deals"), not facts about the business. */
const small = (n: Said): boolean => !n.percent && !n.scaled && Number.isInteger(n.value) && n.value <= 10;

/** Keeps the sentences whose numbers are in the data, and counts the others. */
export function grounded(data: unknown): { read(text: string): string; left_out(): number } {
  const facts = known(data);
  let dropped = 0;
  const holds = (sentence: string): boolean => numbersIn(sentence).every((n) => small(n) || facts.some((f) => Math.abs(f - n.value) <= n.within + 1e-9));
  const read = (text: string): string =>
    text.split("\n").map((line) => line.split(/(?<=[.!?؟…])\s+/).filter((s) => holds(s) || (dropped++, false)).join(" ").trim()).filter(Boolean).join("\n");
  return { read, left_out: () => dropped };
}
