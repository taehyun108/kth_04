import type { PageResult } from "@/lib/pdf/schema";

export type SanitizeReport = {
  emails: number;
  phones: number;
  orcids: number;
  authorBlockRemoved: boolean;
  referencesCut: boolean;
  charsBefore: number;
  charsAfter: number;
};

export type CleanPage = { page: number; text: string; ocr: boolean };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ORCID = /(?:https?:\/\/)?(?:orcid\.org\/)?\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/gi;
// Only unmistakable shapes: a country code, an area code in parentheses, or hyphenated groups. Plain digit groups
// separated by spaces are far more often years and table values.
const PHONE = /(?:\+\d{1,3}[\s-]?\d{1,4}[\s-]\d{3,4}[\s-]\d{4}\b|\(\d{2,4}\)\s?\d{3,4}[\s-]\d{4}\b|\b\d{2,4}-\d{3,4}-\d{4}\b)/g;

const AFFILIATION_WORDS = /@|\b(?:Student |Senior |Life )?(?:Member|Fellow)\b[,\s]*IEEE\b|universit|institut|department|laborator|school of|college|faculty|대학|연구소|학과|연구원|大学|大學|研究所|研究院|学院|\d{4}-\d{4}-\d{4}/i;
const CONTACT_OR_MEMBERSHIP = /@|\b(?:Student |Senior |Life )?(?:Member|Fellow)\b[,\s]*IEEE\b|\d{4}-\d{4}-\d{4}/i;
/** An affiliation word alone is not enough ("... in Korean Universities" is a title): the line must also look like an address line. */
// Korean and Chinese: an affiliation line ends with the institution word, and authors are a list of 2-4 character names.
const CJK_AFFILIATION = /^[^,.，。]{2,60}(?:대학교|대학원|연구소|연구실|연구센터|학과|大学|大學|研究所|研究院|学院|学校)\s*$/;
const CJK_NAMES = /^\(?\s*(?:[가-힣]{2,4}|[\u4e00-\u9fff]{2,4})(?:\s*[,，、·]\s*(?:[가-힣]{2,4}|[\u4e00-\u9fff]{2,4})){1,}\s*\)?$/;
const AUTHORISH = {
  test: (l: string) =>
    CONTACT_OR_MEMBERSHIP.test(l) ||
    CJK_AFFILIATION.test(l.trim()) ||
    CJK_NAMES.test(l.trim()) ||
    (AFFILIATION_WORDS.test(l) && (l.includes(",") || /^\s*[\d*†‡∗]/.test(l))),
};
const NAME_LIST = /^\s*(?:\p{Lu}[\p{L}.'’-]*\s+){1,3}\p{Lu}[\p{L}.'’-]*\d*\s*(?:[,;]|\band\b|&)/u;
// "(Corresponding author: Jane Doe.)" and its Korean and Chinese equivalents name a person on their own line.
/** "Liwei Zhang ZhiMing Tong Linzhe Li∗", "Gahyoun Gim · Sang Hoon Lee": capitalised words only, optionally marked with *, a dagger or a number. */
function looksLikeNames(line: string): boolean {
  const t = line.trim();
  if (t.length < 5 || t.length > 120) return false;
  const tokens = t.split(/[\s,;·•]+/).filter(Boolean);
  const name = /^\p{Lu}[\p{L}.'’-]*[\d*†‡∗]*$/u;
  const words = tokens.filter((x) => !/^(?:and|&)$/i.test(x));
  if (words.length < 2 || !words.every((w) => name.test(w))) return false;
  return /[*†‡∗\d·,;]/.test(t) || words.length >= 4;
}

// Footnote on page 1: "Nicky Mol, J. Micah Prendergast, and Luka Peternel are with the Department of ..., (e-mail: ...)."
const AFFILIATION_FOOTNOTE = /^\s*(?:\p{Lu}[\p{L}.'’-]*\.?[,\s]+(?:and\s+)?){2,8}(?:is|are) with\b/u;

const CORRESPONDING = /corresponding author|correspondence to|교신\s*저자|通讯作者|通信作者/i;
const isAuthorLine = (l: string) => AUTHORISH.test(l) || NAME_LIST.test(l) || looksLikeNames(l) || /[*†‡∗]/.test(l) || CORRESPONDING.test(l);
// \b does not work next to Hangul or Han characters, so the CJK headings must stand alone on their line.
const ABSTRACT_MARK = /^\s*(?:(?:abstract|summary)(?![A-Za-z])|(?:초\s*록|요\s*약|摘\s*要)\s*[:：.]?\s*$)/i;
const REFERENCES = /^\s*(?:\d+[.\s]+)?(?:references?|bibliography|참고\s*문헌|参考文献|参考资料)\s*$/i;
const BACK_MATTER = /^\s*(?:appendix|appendices|부\s*록|附\s*录)\b/i;

/** Removes "Name, Name and Name are with the Department of ... (e-mail: ...)." sentences, which may run over several lines. */
function dropAffiliationFootnotes(lines: string[]): { lines: string[]; removed: boolean } {
  const out: string[] = [];
  let removed = false;
  let open = 0; // lines dropped so far in the sentence being skipped
  for (const line of lines) {
    if (open > 0 || AFFILIATION_FOOTNOTE.test(line)) {
      removed = true;
      const ended = /[.)]\s*$/.test(line) && !/\b(?:e-mail|email):?\s*$/i.test(line);
      open = ended || open >= 7 ? 0 : open + 1;
      continue;
    }
    out.push(line);
  }
  return { lines: out, removed };
}

function count(text: string, re: RegExp): number {
  return (text.match(re) ?? []).length;
}

/**
 * Removes what must not leave the machine when a paper is sent to a free API: e-mail addresses, phone numbers,
 * ORCID iDs, the author and affiliation block under the title, and the reference list (full of names, and of no
 * use for summarising). Best effort: names inside the body or the sentences of an acknowledgement stay.
 */
export function sanitizePages(pages: Pick<PageResult, "page" | "text" | "source">[]): { pages: CleanPage[]; report: SanitizeReport } {
  const report: SanitizeReport = { emails: 0, phones: 0, orcids: 0, authorBlockRemoved: false, referencesCut: false, charsBefore: 0, charsAfter: 0 };
  let inReferences = false;

  const out: CleanPage[] = pages.map((p, index) => {
    report.charsBefore += p.text.length;
    // Count on the original text, so lines dropped with the author block are counted too.
    report.emails += count(p.text, EMAIL);
    report.orcids += count(p.text, ORCID);
    report.phones += count(p.text.replace(ORCID, ""), PHONE); // an ORCID iD looks like a phone number
    let lines = p.text.split("\n");

    if (index === 0) {
      const f = dropAffiliationFootnotes(lines);
      lines = f.lines;
      if (f.removed) report.authorBlockRemoved = true;
    }

    // Author block: on page 1. It starts at the first line that looks like an affiliation or contact line (or at the
    // first blank line before an abstract heading) and grows upward over lines that look like author names or
    // markers. It ends at the abstract heading or, when the paper has none, at the first long paragraph line.
    if (index === 0) {
      const abs = lines.findIndex((l) => ABSTRACT_MARK.test(l));
      const hasAbs = abs > 1 && abs <= 40;
      const limit = hasAbs ? abs : Math.min(lines.length, 16);
      let start = lines.findIndex((l, i) => i >= 1 && i < limit && (AUTHORISH.test(l) || (hasAbs && l.trim() === "")));
      if (start < 0) start = lines.findIndex((l, i) => i >= 1 && i < limit && looksLikeNames(l));
      if (start >= 1) {
        while (start > 1 && isAuthorLine(lines[start - 1])) start--;
        let end = hasAbs ? abs : lines.findIndex((l, i) => i > start && l.trim().length >= 60 && !isAuthorLine(l));
        if (end < 0) end = Math.min(lines.length, start + 1);
        lines = [...lines.slice(0, start), "[저자·소속 정보 제거됨]", ...lines.slice(end)];
        report.authorBlockRemoved = true;
      }
    }

    // Reference list: from its heading to an appendix heading or the end of the paper.
    const kept: string[] = [];
    for (const line of lines) {
      if (CORRESPONDING.test(line)) continue;
      if (!inReferences && REFERENCES.test(line)) {
        inReferences = true;
        report.referencesCut = true;
        kept.push("[참고문헌 생략됨]");
        continue;
      }
      if (inReferences && BACK_MATTER.test(line)) inReferences = false;
      if (!inReferences) kept.push(line);
    }

    let text = kept.join("\n");
    text = text.replace(EMAIL, "[이메일]").replace(ORCID, "[ORCID]").replace(PHONE, "[전화번호]");
    report.charsAfter += text.length;
    return { page: p.page, text, ocr: p.source === "ocr" };
  });

  return { pages: out, report };
}
