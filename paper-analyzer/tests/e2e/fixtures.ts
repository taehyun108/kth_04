import { existsSync } from "node:fs";
import path from "node:path";

export const FIXTURES = path.join(__dirname, "..", "..", "fixtures");
export const PAPERS = path.join(FIXTURES, "papers");

export const fixture = (name: string) => (name === "hello.pdf" ? path.join(FIXTURES, name) : path.join(PAPERS, name));
export const hasFixture = (name: string) => existsSync(fixture(name));

/**
 * Scanned test PDFs are generated from the downloaded papers by make-scanned.setup.ts.
 * `pages` are 1-based pages of `source`.
 */
export const SCANS = [
  { out: "scan-ko.pdf", source: "2406.19679.pdf", pages: [2, 3, 4], lang: "kor+eng", minF1: 0.75 },
  { out: "scan-en.pdf", source: "2505.04722.pdf", pages: [1, 2], lang: "eng", minF1: 0.88 },
  { out: "scan-zh.pdf", source: "2611.27506.pdf", pages: [13, 14], lang: "chi_sim+eng", minF1: 0.88 },
] as const;
