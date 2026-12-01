import type { PageResult, ScriptKind } from "./schema";

/** Pages with fewer non-space characters than this are treated as "no text layer" and sent to OCR. */
export const MIN_TEXT_CHARS = 25;

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힣]/g;
const HAN = /[㐀-䶿一-鿿豈-﫿]/g;
const KANA = /[぀-ヿ]/g;
const LATIN = /[A-Za-zÀ-ɏ]/g;

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

export function countChars(s: string): number {
  return s.replace(/\s+/g, "").length;
}

export function needsOcr(charCount: number, min: number = MIN_TEXT_CHARS): boolean {
  return charCount < min;
}

/**
 * Guesses the dominant script of a page. Bilingual pages are classified by their majority script.
 * Returns "none" when there are too few letters to decide.
 */
export function detectScript(text: string): ScriptKind {
  const hangul = count(text, HANGUL);
  const han = count(text, HAN);
  const kana = count(text, KANA);
  const latin = count(text, LATIN);
  const letters = hangul + han + kana + latin;
  if (letters < 20) return "none";
  if (kana / letters >= 0.1) return "other"; // Japanese: not supported yet
  if (hangul / letters >= 0.15) return "ko";
  if (han / letters >= 0.15) return "zh";
  if (latin / letters >= 0.6) return "en";
  return "other";
}

export type ScriptSummary = {
  counts: Record<ScriptKind, number>;
  /** Most common script among pages that have one, or "none". */
  dominant: ScriptKind;
  /** True when at least two different scripts each cover pages. */
  mixed: boolean;
};

export function summarizeScripts(pages: Pick<PageResult, "script">[]): ScriptSummary {
  const counts: Record<ScriptKind, number> = { ko: 0, zh: 0, en: 0, other: 0, none: 0 };
  for (const p of pages) counts[p.script]++;
  const real = (["ko", "zh", "en", "other"] as const).filter((k) => counts[k] > 0);
  const dominant = real.sort((a, b) => counts[b] - counts[a])[0] ?? "none";
  return { counts, dominant, mixed: real.length > 1 };
}

/**
 * After OCR, decides whether its text should replace the page's (tiny) text layer. A scan with a stamp or page
 * number has a few characters of layer text but needs OCR; a short real page must keep its exact text layer.
 * OCR only wins when it found clearly more than the layer holds.
 */
export function ocrBeatsTextLayer(layerChars: number, ocrChars: number, min: number = MIN_TEXT_CHARS): boolean {
  return ocrChars >= min && ocrChars > layerChars * 2;
}

/** The language set to use for OCR once the script is known. Four packs at once are slower and no better. */
export function ocrLangsFor(script: ScriptKind): string[] {
  switch (script) {
    case "ko":
      return ["kor", "eng"];
    case "zh":
      return ["chi_sim", "eng"];
    default:
      return ["eng"];
  }
}

/** Joins pdf.js text items into lines. Items flagged `hasEOL` end a line. */
export function composeText(items: { str: string; hasEOL?: boolean }[]): string {
  let out = "";
  for (const it of items) {
    out += it.str;
    if (it.hasEOL) out += "\n";
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
