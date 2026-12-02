import { mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeAllDbs, getDb } from "@/lib/db";
import { createCategory, listCategories, listSidebarPapers, setNote, setPaperCategory } from "@/lib/records";
import type { Extraction } from "@/lib/pdf/schema";
import { pageTextsEtag, readPages, readPageSummaries, readPageTexts, savePaper } from "@/lib/storage/papers";
import { paperDir } from "@/lib/storage/paths";

const pdf = (n: number) => Buffer.from(`%PDF-1.4\n% paper ${n}\n%%EOF\n`);
const box = { str: "word", x: 1, y: 2, w: 3, h: 4 };
const extraction = (n: number): Extraction => ({
  fileName: `p${n}.pdf`, sensitive: false, pageCount: 2, totalMs: 1,
  pages: [
    { page: 1, width: 612, height: 792, source: "text", text: "First page text", charCount: 15, script: "en", boxes: Array(500).fill(box), ms: 1 },
    { page: 2, width: 612, height: 792, source: "ocr", text: "Second page text", charCount: 16, script: "en", boxes: Array(500).fill(box), ms: 1, ocrConfidence: 81, ocrLang: "eng" },
  ],
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-light-"));
  process.env.PAPER_DATA_DIR = dir;
});
afterEach(async () => {
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("light page data", () => {
  it("is written beside the full file, much smaller, and gives the same text and summaries", async () => {
    const { id } = await savePaper(pdf(1), extraction(1));
    const full = (await stat(path.join(paperDir(id), "pages.json"))).size;
    const light = (await stat(path.join(paperDir(id), "pages.light.json"))).size;
    expect(light).toBeLessThan(full / 20);
    expect(await readPageTexts(id)).toEqual([{ page: 1, text: "First page text" }, { page: 2, text: "Second page text" }]);
    expect(await readPageSummaries(id)).toEqual([{ page: 1, source: "text", charCount: 15 }, { page: 2, source: "ocr", charCount: 16, ocrConfidence: 81 }]);
    expect((await readPages(id))!.pages[0].boxes).toHaveLength(500); // the full data is untouched
  });

  it("is rebuilt when it is missing (papers saved by an earlier version) or damaged", async () => {
    const { id } = await savePaper(pdf(2), extraction(2));
    const file = path.join(paperDir(id), "pages.light.json");
    await rm(file);
    expect((await readPageTexts(id))![1].text).toBe("Second page text");
    expect(JSON.parse(await readFile(file, "utf8")).pages).toHaveLength(2); // written again
    await writeFile(file, "{ not json");
    expect((await readPageSummaries(id))![0]).toMatchObject({ page: 1 });
    expect(JSON.parse(await readFile(file, "utf8")).pages).toHaveLength(2);
    expect(await readPageTexts("0".repeat(24))).toBeNull();
    expect(await readPageTexts("../x")).toBeNull();
  });

  it("is replaced, and the tag changes, when the paper is read again", async () => {
    const { id } = await savePaper(pdf(3), extraction(3));
    const before = await pageTextsEtag(id);
    expect(before).toMatch(/^"[0-9a-z]+-[0-9a-z]+"$/);
    expect(await pageTextsEtag(id)).toBe(before); // stable while nothing changes
    const again = extraction(3);
    again.pages[0].text = "A different first page";
    again.pages[0].charCount = 22;
    await savePaper(pdf(3), again);
    await utimes(path.join(paperDir(id), "pages.json"), new Date(), new Date(Date.now() + 5000)); // coarse file clocks
    expect(await pageTextsEtag(id)).not.toBe(before);
    expect((await readPageTexts(id))![0].text).toBe("A different first page");
    expect(await pageTextsEtag("0".repeat(24))).toBeNull();
  });
});

describe("list queries", () => {
  it("counts every category in one pass, and the slim list carries what the left pane shows", async () => {
    const a = (await savePaper(pdf(1), extraction(1))).id;
    const b = (await savePaper(pdf(2), extraction(2))).id;
    const c = (await savePaper(pdf(3), extraction(3))).id;
    const leaf = createCategory("배터리 > 양극재");
    const other = createCategory("연료전지");
    setPaperCategory(a, leaf.id);
    setPaperCategory(b, leaf.id);
    setPaperCategory(c, other.id);
    setNote(b, { relevant: true });
    const cats = listCategories();
    expect(Object.fromEntries(cats.map((x) => [x.path, [x.count, x.total]]))).toEqual({ 배터리: [0, 2], "배터리 › 양극재": [2, 2], 연료전지: [1, 1] });
    getDb().prepare("UPDATE papers SET title = 'Named' WHERE id = ?").run(b);
    const slim = listSidebarPapers();
    expect(slim).toHaveLength(3);
    expect(slim.find((p) => p.id === b)).toEqual({ id: b, title: "Named", categoryId: leaf.id, relevant: true, pageCount: 2, year: null });
    expect(slim.find((p) => p.id === a)!.title).toBe("p1.pdf"); // no title yet: the file name
  });

  it("uses indexes for the list and the counts", () => {
    const plan = (sql: string) => (getDb().prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(" | ");
    expect(plan("SELECT category_id, COUNT(*) FROM papers WHERE category_id IS NOT NULL GROUP BY category_id")).toMatch(/papers_category/);
    expect(plan("SELECT id FROM papers ORDER BY updated_at DESC, id")).toMatch(/papers_updated/);
  });
});
