import { parseCaption } from "./detect";

type Ref = { id: string; kind: "figure" | "table"; number: number | null; label: string; page: number };

/**
 * Finds the stored figure or table a text refers to. The text writes "Figure 3", "Fig. 3", "图 1", "그림 2" or
 * "Table II"; the match is by kind and number. When a bilingual paper has both an English and a Chinese Figure 1,
 * the one written in the same script as the reference wins.
 */
export function resolveFigure<T extends Ref>(reference: string, figures: T[]): T | null {
  const cap = parseCaption(reference.trim());
  if (!cap) return null;
  const same = figures.filter((f) => f.kind === cap.kind && f.number === cap.number);
  if (same.length === 0) return null;
  const sameScript = same.find((f) => parseCaption(f.label)?.script === cap.script);
  return sameScript ?? same[0];
}

/** The figures a section refers to, in the order mentioned, without duplicates. */
export function resolveAll<T extends Ref>(references: string[], figures: T[]): T[] {
  const out: T[] = [];
  for (const r of references) {
    const f = resolveFigure(r, figures);
    if (f && !out.some((o) => o.id === f.id)) out.push(f);
  }
  return out;
}
