import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { analyzePaper } from "@/lib/ai/analyze";
import { MockProvider, resetMockCalls } from "@/lib/ai/mock";
import { closeAllDbs, getDb } from "@/lib/db";
import { applyAnalysisCategory, createCategory, deleteCategory, getNote, listCategories, listRecords, renameCategory, RecordError, setNote, setPaperCategory } from "@/lib/records";
import type { Extraction } from "@/lib/pdf/schema";
import { deletePaper, getPaper, savePaper } from "@/lib/storage/papers";

const pdf = (n: number) => Buffer.from(`%PDF-1.4\n% paper ${n}\n%%EOF\n`);
const extraction = (text: string, name = "p.pdf"): Extraction => ({
  fileName: name, sensitive: false, pageCount: 1, totalMs: 1,
  pages: [{ page: 1, width: 612, height: 792, source: "text", text, charCount: text.length, script: "en", boxes: [], ms: 1 }],
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-records-"));
  process.env.PAPER_DATA_DIR = dir;
  resetMockCalls();
});
afterEach(async () => {
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function paper(n: number, text = "A long enough line of text for the mock to quote from the paper") {
  return (await savePaper(pdf(n), extraction(text, `paper${n}.pdf`))).id;
}

describe("categories", () => {
  it("creates, de-duplicates (case-insensitively), renames and deletes", () => {
    const a = createCategory("  로봇   공학 ");
    expect(a.name).toBe("로봇 공학");
    expect(createCategory("로봇 공학").id).toBe(a.id);
    expect(listCategories()).toHaveLength(1);
    createCategory("Vision");
    expect(() => renameCategory(a.id, "vision")).toThrow(RecordError);
    expect(renameCategory(a.id, "로봇").name).toBe("로봇");
    expect(() => createCategory("")).toThrow(RecordError);
    expect(() => createCategory("x".repeat(41))).toThrow(RecordError);
    expect(deleteCategory(a.id)).toBe(true);
    expect(deleteCategory(a.id)).toBe(false);
  });

  it("leaves papers uncategorised when their category is deleted", async () => {
    const id = await paper(1);
    const c = createCategory("A");
    setPaperCategory(id, c.id);
    expect(getPaper(id)?.categoryId).toBe(c.id);
    deleteCategory(c.id);
    expect(getPaper(id)?.categoryId).toBeNull();
    expect(() => setPaperCategory(id, 9999)).toThrow(RecordError);
    expect(() => setPaperCategory("0".repeat(24), null)).toThrow(RecordError);
  });

  it("uses the model's category choice only when it names one of the user's and the paper has none", async () => {
    const id = await paper(1);
    expect(applyAnalysisCategory(id, "Missing")).toBe(false);
    const c = createCategory("Human-Robot");
    expect(applyAnalysisCategory(id, "human-robot")).toBe(true);
    expect(getPaper(id)?.categoryId).toBe(c.id);
    const other = createCategory("Other");
    expect(applyAnalysisCategory(id, "Other")).toBe(false); // already categorised: the user's choice stays
    expect(getPaper(id)?.categoryId).toBe(c.id);
    expect(other.id).not.toBe(c.id);
  });

  it("assigns a category during analysis when the model picks one from the list", async () => {
    createCategory("Robotics");
    const id = await paper(1);
    await analyzePaper(id, { provider: new MockProvider("m") }); // the mock picks the first category in the prompt
    expect(getPaper(id)?.categoryId).not.toBeNull();
  });
});

describe("notes", () => {
  it("stores the relevance mark and memo independently", async () => {
    const id = await paper(1);
    expect(getNote(id)).toEqual({ relevant: false, memo: "" });
    setNote(id, { relevant: true });
    setNote(id, { memo: "중요" });
    expect(getNote(id)).toEqual({ relevant: true, memo: "중요" });
    // the API passes only the fields that were sent; the others arrive as undefined and must not erase stored values
    setNote(id, { relevant: false, memo: undefined });
    expect(getNote(id)).toEqual({ relevant: false, memo: "중요" });
    setNote(id, { relevant: undefined, memo: "" });
    expect(getNote(id)).toEqual({ relevant: false, memo: "" });
    expect(() => setNote(id, { memo: "x".repeat(5001) })).toThrow(RecordError);
    expect(() => setNote("0".repeat(24), { relevant: true })).toThrow(RecordError);
  });
});

describe("listRecords", () => {
  it("searches titles, file names, keywords, memos and analysis text, and escapes wildcards", async () => {
    const a = await paper(1);
    const b = await paper(2);
    getDb().prepare("UPDATE papers SET title = 'Soft Robots', keywords = ? WHERE id = ?").run(JSON.stringify(["soft actuators"]), a);
    setNote(b, { memo: "읽어볼 것: 100% 중요" });
    await analyzePaper(b, { provider: new MockProvider("m") });
    expect(listRecords({ q: "soft robots" }).map((r) => r.id)).toEqual([a]);
    expect(listRecords({ q: "actuators" }).map((r) => r.id)).toEqual([a]);
    expect(listRecords({ q: "paper2.pdf" }).map((r) => r.id)).toEqual([b]);
    expect(listRecords({ q: "100%" }).map((r) => r.id)).toEqual([b]);
    expect(listRecords({ q: "%" }).map((r) => r.id)).toEqual([b]); // a literal percent sign, not "everything"
    expect(listRecords({ q: "모의 요약" }).map((r) => r.id)).toEqual([b]); // text of the stored analysis
    expect(listRecords({ q: "nothing like this" })).toEqual([]);
  });

  it("filters by category, uncategorised, and relevance, and reports status flags", async () => {
    const a = await paper(1);
    const b = await paper(2);
    const c = createCategory("Vision");
    setPaperCategory(a, c.id);
    setNote(b, { relevant: true });
    expect(listRecords({ categoryId: c.id }).map((r) => r.id)).toEqual([a]);
    expect(listRecords({ categoryId: "none" }).map((r) => r.id)).toEqual([b]);
    const rel = listRecords({ relevantOnly: true });
    expect(rel.map((r) => r.id)).toEqual([b]);
    expect(rel[0]).toMatchObject({ relevant: true, analyzed: false, categoryName: null });
    expect(listRecords().find((r) => r.id === a)).toMatchObject({ categoryName: "Vision" });
  });

  it("removes everything about a deleted paper, including notes and analyses", async () => {
    const id = await paper(1);
    setNote(id, { relevant: true, memo: "m" });
    await analyzePaper(id, { provider: new MockProvider("m") });
    await deletePaper(id);
    for (const t of ["notes", "analyses", "figures", "papers"]) expect((getDb().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n).toBe(0);
    await expect(stat(path.join(dir, "papers", id))).rejects.toThrow();
  });
});
