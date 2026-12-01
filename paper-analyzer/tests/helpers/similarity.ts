function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const k = s.slice(i, i + 2);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

const total = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);

/**
 * Order-insensitive text similarity (character bigrams, whitespace ignored). Insensitive to column order,
 * which differs between a PDF text layer and OCR output on two-column papers.
 */
export function bigramScores(truth: string, candidate: string): { precision: number; recall: number; f1: number } {
  const T = bigrams(truth.replace(/\s+/g, ""));
  const C = bigrams(candidate.replace(/\s+/g, ""));
  let overlap = 0;
  for (const [k, v] of T) overlap += Math.min(v, C.get(k) ?? 0);
  const precision = overlap / Math.max(1, total(C));
  const recall = overlap / Math.max(1, total(T));
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);
  return { precision: +precision.toFixed(3), recall: +recall.toFixed(3), f1: +f1.toFixed(3) };
}
