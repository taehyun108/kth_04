import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSegments, detectFigures, parseCaption } from "@/lib/figures/detect";
import type { TextBox } from "@/lib/pdf/schema";
import { readPaper } from "../helpers/readPaper";

const box = (str: string, x: number, y: number, w: number, h = 10): TextBox => ({ str, x, y, w, h });
const para = (text: string, x: number, y: number, w = 250) => box(text, x, y, w);
const LONG = "The quick brown fox jumps over the lazy dog while the committee reviews the results";

type Holes = { left?: [number, number]; right?: [number, number] };

/** Two columns of running text, with optional empty stretches where a figure or table would be. */
function twoColumnPage(extra: TextBox[], holes: Holes): { page: number; width: number; height: number; boxes: TextBox[] } {
  const inHole = (y: number, h?: [number, number]) => !!h && y > h[0] - 11 && y < h[1];
  const boxes: TextBox[] = [];
  for (let y = 60; y < 740; y += 12) {
    if (!inHole(y, holes.left)) boxes.push(para(LONG, 50, y));
    if (!inHole(y, holes.right)) boxes.push(para(LONG, 312, y));
  }
  return { page: 1, width: 612, height: 792, boxes: [...boxes, ...extra] };
}

describe("parseCaption", () => {
  it("reads Latin, Chinese and Korean captions", () => {
    expect(parseCaption("Fig. 3. Block diagram")).toMatchObject({ kind: "figure", number: 3, label: "Figure 3", script: "latin" });
    expect(parseCaption("Figure 12: Results")).toMatchObject({ kind: "figure", number: 12 });
    expect(parseCaption("TABLE II")).toMatchObject({ kind: "table", number: 2, label: "Table 2" });
    expect(parseCaption("Table 4. Parameters")).toMatchObject({ kind: "table", number: 4 });
    expect(parseCaption("图 2: 校准曲线")).toMatchObject({ kind: "figure", number: 2, label: "图 2", script: "zh" });
    expect(parseCaption("表3 汇总")).toMatchObject({ kind: "table", number: 3, script: "zh" });
    expect(parseCaption("그림 1. 구성도")).toMatchObject({ kind: "figure", number: 1, label: "그림 1", script: "ko" });
  });
  it("ignores text that merely starts with a similar word", () => {
    expect(parseCaption("Figures of merit are listed")).toBeNull();
    expect(parseCaption("Tablet computers")).toBeNull();
    expect(parseCaption("Figure")).toBeNull();
    expect(parseCaption("Fig. IV shows")).toBeNull(); // Roman numerals are only for tables
  });
});

describe("detectFigures on synthetic pages", () => {
  it("puts a figure region between the last paragraph line and the caption, inside its column", () => {
    const page = twoColumnPage([box("Fig. 1. A diagram of the method.", 50, 400, 250)], { left: [250, 420] });
    const [c] = detectFigures([page]);
    expect(c).toMatchObject({ id: "fig-01", kind: "figure", page: 1, layout: "left" });
    // The last body line above the hole ends at about y=250 (a line at y=240 is 10 tall).
    expect(c.region.y).toBeGreaterThan(235);
    expect(c.region.y).toBeLessThan(262);
    expect(c.region.y + c.region.h).toBeLessThanOrEqual(400);
    expect(c.region.x).toBeLessThan(55);
    expect(c.region.x + c.region.w).toBeLessThan(312); // does not run into the right column
  });

  it("puts a table region below its caption", () => {
    const rows = [0, 1, 2, 3].flatMap((i) => [box("Name", 312, 300 + i * 12, 40), box("Value", 420, 300 + i * 12, 40), box("Unit", 520, 300 + i * 12, 30)]);
    const page = twoColumnPage([box("TABLE I", 312, 280, 60), ...rows], { right: [270, 360] });
    const t = detectFigures([page]).find((c) => c.kind === "table")!;
    expect(t).toMatchObject({ id: "tab-01", number: 1 });
    expect(t.region.y).toBeGreaterThan(285);
    expect(t.region.y).toBeLessThan(310);
    // The table rows end at about y=348; the next paragraph line starts at 360.
    expect(t.region.y + t.region.h).toBeGreaterThan(340);
    expect(t.region.y + t.region.h).toBeLessThan(366);
  });

  it("stops one figure's region at the caption of the figure above it", () => {
    const page = twoColumnPage(
      [box("Fig. 1. First figure.", 50, 200, 250), box("Fig. 2. Second figure.", 50, 400, 250)],
      { left: [190, 420] },
    );
    const found = detectFigures([page]);
    const second = found.find((c) => c.id === "fig-02")!;
    expect(second.region.y).toBeGreaterThanOrEqual(205); // below the first caption, not above it
  });

  it("accepts Chinese captions with a delimiter but not running sentences that start with 表 1", () => {
    const page = twoColumnPage([box("图 1: 方法示意图", 50, 400, 250), box("表 2 列出了六套情景下的占比数据说明文字内容", 50, 300, 250)], { left: [250, 420] });
    const ids = detectFigures([page]).map((c) => c.id);
    expect(ids).toContain("fig-zh-01");
    expect(ids).not.toContain("tab-zh-02");
  });

  it("ignores in-text references that begin a line without a delimiter", () => {
    const page = twoColumnPage([box("Fig. 3 shows the results of the experiment in detail", 50, 400, 250)], { left: [250, 420] });
    expect(detectFigures([page])).toEqual([]);
  });

  it("builds segments that split at wide gaps (columns, table cells)", () => {
    const segs = buildSegments([box("left", 10, 10, 30), box("text", 41, 10, 30), box("far right", 200, 10, 50)]);
    expect(segs.map((s) => s.text)).toEqual(["left text", "far right"]);
    expect(segs[0].rowSegs).toBe(2);
  });

  it("ignores vertical axis titles when judging line structure", () => {
    const segs = buildSegments([box("Frequency (Hz)", 10, 100, 9, 80), box("plain line of text here", 40, 150, 120)]);
    expect(segs).toHaveLength(1);
  });
});

// Real papers (downloaded by npm run fetch:papers). Counts are what a reader sees in the PDFs.
const FIXTURES = path.join(__dirname, "..", "..", "fixtures", "papers");
const REAL: Record<string, { figures: number; tables: number }> = {
  "2505.04722": { figures: 6, tables: 2 },
  "2410.10125": { figures: 12, tables: 10 },
  "2311.14327": { figures: 14, tables: 0 },
};
describe("detectFigures on real papers", () => {
  for (const [id, want] of Object.entries(REAL)) {
    const file = path.join(FIXTURES, `${id}.pdf`);
    it.skipIf(!existsSync(file))(`${id}: finds every figure and table caption`, async () => {
      const found = detectFigures(await readPaper(file));
      expect(found.filter((c) => c.kind === "figure")).toHaveLength(want.figures);
      expect(found.filter((c) => c.kind === "table")).toHaveLength(want.tables);
      for (const c of found) {
        expect(c.region.w).toBeGreaterThan(20);
        expect(c.region.h).toBeGreaterThan(10);
        expect(c.caption.length).toBeGreaterThan(3);
      }
    }, 60_000);
  }

  it.skipIf(!existsSync(path.join(FIXTURES, "2406.19679.pdf")))("Korean paper: two-column layout is recognised even on pages that are mostly figures", async () => {
    const found = detectFigures(await readPaper(path.join(FIXTURES, "2406.19679.pdf")));
    const fig1 = found.find((c) => c.id === "fig-01")!;
    expect(fig1.layout).toBe("right"); // caption sits in the right column of page 3
    expect(fig1.region.x).toBeGreaterThan(280); // and the left column's Korean text is not part of it
  }, 60_000);
});
