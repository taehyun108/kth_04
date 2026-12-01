import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sanitizePages } from "@/lib/ai/sanitize";
import { readPaper } from "../helpers/readPaper";

const FIXTURES = path.join(__dirname, "..", "..", "fixtures", "papers");
// Author names that appear on page 1 of each paper and must not survive cleaning.
const AUTHORS: Record<string, string[]> = {
  "2505.04722": ["Prendergast", "Abbink", "Peternel"],
  "2406.19679": ["Gahyoun"],
  "2311.14327": ["최재웅", "김휘강"],
  "2611.27506": ["Liwei", "ZhiMing"],
  "2611.13607": ["Liwei", "ZhiMing"],
};

describe("sanitizePages on real papers", () => {
  for (const id of ["2505.04722", "2410.10125", "2406.19679", "2311.14327", "2611.27506", "2611.13607"]) {
    const file = path.join(FIXTURES, `${id}.pdf`);
    it.skipIf(!existsSync(file))(`${id}: author block and reference list are gone, text and numbers are intact`, async () => {
      const raw = await readPaper(file);
      const { pages, report } = sanitizePages(raw);
      expect(report.authorBlockRemoved).toBe(true);
      expect(report.referencesCut).toBe(true);
      expect(report.phones, "year and table digits must not be treated as phone numbers").toBe(0);
      for (const name of AUTHORS[id] ?? []) {
        expect(raw[0].text, `${name} is on page 1 of the original`).toContain(name);
        expect(pages[0].text).not.toContain(name);
      }
      // the title and the start of the abstract survive
      expect(pages[0].text.length).toBeGreaterThan(raw[0].text.length * 0.5);
      expect(report.charsAfter).toBeGreaterThan(report.charsBefore * 0.4);
    }, 60_000);
  }
});
