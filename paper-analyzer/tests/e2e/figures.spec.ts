import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import { fixture, hasFixture } from "./fixtures";
import { manifest, run, test } from "./helpers";

const REVIEW = path.join(__dirname, "..", "..", ".figure-review");
// Regions that were checked by eye (see PLAN.md, step 2). A change that moves one by more than TOLERANCE points is a regression.
// Regenerate after a deliberate improvement with: UPDATE_FIGURE_BASELINE=1 npx playwright test figures.spec
const BASELINE_FILE = path.join(__dirname, "figure-baseline.json");
const TOLERANCE = 10;
type Rect = [number, number, number, number];
const baseline: Record<string, Record<string, Rect>> = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, "utf8")) : {};
const actual: Record<string, Record<string, Rect>> = {};
// Captions that really exist in each paper (counted by reading the PDFs). `min` leaves room for odd layouts.
const MIN_FOUND: Record<string, number> = { "2505.04722": 8, "2410.10125": 22, "2406.19679": 8, "2311.14327": 14, "2611.27506": 8, "2611.13607": 14 };
const EXPECTED: Record<string, { figures: number; tables: number }> = {
  "2505.04722": { figures: 6, tables: 2 },
  "2410.10125": { figures: 12, tables: 10 },
  "2406.19679": { figures: 8, tables: 1 },
  "2311.14327": { figures: 14, tables: 0 },
  "2611.27506": { figures: 4, tables: 5 },
  "2611.13607": { figures: 4, tables: 12 },
};

// Crops judged wrong when reviewed by eye. Mostly false captions in the Chinese halves of the bilingual PDFs and a
// pale bar chart; the manual editor exists for these.
const KNOWN_BAD: Record<string, string[]> = {
  "2611.27506": ["fig-01", "fig-zh-01", "tab-zh-02", "tab-zh-03"],
  "2611.13607": ["tab-02", "tab-zh-02", "fig-01"],
};

test.describe("figures and tables", () => {
  test.setTimeout(150_000);
  rmSync(REVIEW, { recursive: true, force: true });

  for (const paper of manifest.papers) {
    test(`${paper.id}: captions are found and cropped`, async ({ page, request }) => {
      test.skip(!hasFixture(`${paper.id}.pdf`), "run npm run fetch:papers");
      const { id } = await run(page, fixture(`${paper.id}.pdf`), {}, 120_000);
      const { figures } = await (await request.get(`/api/papers/${id}/figures`)).json();
      const dir = path.join(REVIEW, paper.id);
      mkdirSync(dir, { recursive: true });
      for (const f of figures) {
        const res = await request.get(`/api/papers/${id}/figures/${f.id}/image`);
        expect(res.status(), f.id).toBe(200);
        expect(res.headers()["content-type"]).toBe("image/png");
        const out = path.join(dir, `p${String(f.page).padStart(2, "0")}-${f.id}.png`);
        writeFileSync(out, await res.body());
      }
      actual[paper.id] = Object.fromEntries(figures.map((f: { id: string; x: number; y: number; w: number; h: number }) => [f.id, [f.x, f.y, f.w, f.h] as Rect]));
      for (const [figId, want] of Object.entries(baseline[paper.id] ?? {})) {
        const got = actual[paper.id][figId];
        expect(got, `${paper.id} ${figId} is no longer found`).toBeDefined();
        want.forEach((v, i) => expect(Math.abs(got[i] - v), `${paper.id} ${figId} edge ${["x", "y", "w", "h"][i]} moved`).toBeLessThanOrEqual(TOLERANCE));
      }
      const nf = figures.filter((f: { kind: string }) => f.kind === "figure").length;
      const nt = figures.filter((f: { kind: string }) => f.kind === "table").length;
      const exp = EXPECTED[paper.id];
      const summary = await page.getByTestId("figures-summary").textContent();
      console.log(`FIG-RESULT ${paper.id}: found ${nf} figures + ${nt} tables (caption-bearing in paper: ${exp.figures} + ${exp.tables}) | ${summary}`);
      expect(nf + nt, "found fewer captions than before").toBeGreaterThanOrEqual(MIN_FOUND[paper.id]);
      expect(nf).toBeLessThanOrEqual(exp.figures + 4); // bilingual PDFs list each caption twice
    });
  }
});

test.afterAll(() => {
  if (process.env.UPDATE_FIGURE_BASELINE) {
    // Only figures verified by eye belong in the baseline; known-bad ones are listed in KNOWN_BAD and left out.
    const out: Record<string, Record<string, Rect>> = {};
    for (const [paperId, figs] of Object.entries(actual)) {
      out[paperId] = Object.fromEntries(Object.entries(figs).filter(([id]) => !(KNOWN_BAD[paperId] ?? []).includes(id)));
    }
    writeFileSync(BASELINE_FILE, JSON.stringify(out, null, 1) + "\n");
  }
});
