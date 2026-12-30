/**
 * Keeps the tasks of one meeting from being added twice. The AI is shown what is there already, which catches other words for the
 * same thing; the keys below catch what it repeats all the same. Nothing is compared by likeness: joining "Review Q3 budget" and
 * "Review Q4 budget" would lose a task, which is worse than having one twice.
 */
const SHOWN = 40;
const FOLD: Record<string, string> = { "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ى": "ي", "ة": "ه" };

/** The same for titles that differ only in capitals, marks, spaces or the way Arabic letters are written. */
export const titleKey = (title: string): string =>
  title.toLowerCase().replace(/[\u0640\u064B-\u0652\u0670]/g, "").replace(/[أإآٱىة]/g, (c) => FOLD[c]).replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();

/** Titles by their key, the first one of each. */
export function byKey(titles: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const title of titles) if (titleKey(title) && !map.has(titleKey(title))) map.set(titleKey(title), title);
  return map;
}

/** Nothing for a meeting without tasks. */
export function onTheBoard(existing: Map<string, string>): string {
  if (!existing.size) return "";
  return `\n\nThese action items were ALREADY extracted from this meeting and are on the board:\n- ${[...existing.values()].slice(0, SHOWN).join("\n- ")}\n\nReturn ONLY genuinely NEW action items that are not already covered by that list. A reworded version of an item above is NOT new. If everything is already covered, return no tasks.`;
}
