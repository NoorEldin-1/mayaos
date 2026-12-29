export const MAX_CHARS = 1500;
export const OVERLAP = 200;

/** Whole paragraphs together, up to a size a search can work with. Each piece begins with the end of the one before it, so a fact on the border is not lost. */
export function chunk(source: string): string[] {
  const text = source.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+/g, " ").trim();
  if (!text) return [];
  // Counted in characters people see: Arabic letters and emoji are not cut in half.
  if ([...text].length <= MAX_CHARS) return [text];
  const units = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).flatMap((paragraph) => {
    const letters = [...paragraph];
    return Array.from({ length: Math.ceil(letters.length / MAX_CHARS) }, (_, i) => letters.slice(i * MAX_CHARS, (i + 1) * MAX_CHARS).join(""));
  });
  const chunks: string[] = [];
  let current = "";
  for (const unit of units) {
    const candidate = current ? `${current}\n\n${unit}` : unit;
    if (current && [...candidate].length > MAX_CHARS) {
      chunks.push(current);
      current = `${[...current].slice(-OVERLAP).join("").trim()}\n\n${unit}`;
    } else current = candidate;
  }
  if (current.trim()) chunks.push(current);
  return chunks;
}
