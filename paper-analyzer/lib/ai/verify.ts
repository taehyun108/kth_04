export type PageText = { page: number; text: string };

/** Lower-case letters and digits only: ignores spacing, punctuation, line-break hyphenation, ligatures and width variants. */
export function normalizeForMatch(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/­/g, "")
    .replace(/-\s*\n\s*/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const MIN_FRAGMENT = 8;

export type QuoteCheck = { verified: boolean; page: number | null; corrected: boolean };

/**
 * Checks that a quotation really occurs in the paper. A model may mark a quote with "..." to skip words; every
 * fragment must occur. The claimed page is tried first; a quote found on another page is accepted with the page corrected.
 */
export function verifyQuote(quote: string, pages: PageText[], claimedPage: number): QuoteCheck {
  const fragments = quote
    .split(/…|\.{3}/)
    .map(normalizeForMatch)
    .filter((f) => f.length > 0);
  if (fragments.length === 0 || fragments.some((f) => f.length < MIN_FRAGMENT)) return { verified: false, page: null, corrected: false };

  const norm = pages.map((p) => ({ page: p.page, text: normalizeForMatch(p.text) }));
  const hasAll = (text: string) => fragments.every((f) => text.includes(f));

  const claimed = norm.find((p) => p.page === claimedPage);
  if (claimed && hasAll(claimed.text)) return { verified: true, page: claimedPage, corrected: false };
  const other = norm.find((p) => hasAll(p.text));
  if (other) return { verified: true, page: other.page, corrected: true };
  // A quote that runs across a page break: look at the pages joined.
  const joined = norm.map((p) => p.text).join("");
  return hasAll(joined) ? { verified: true, page: claimedPage, corrected: false } : { verified: false, page: null, corrected: false };
}
