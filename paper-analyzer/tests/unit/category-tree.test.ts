import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeAllDbs, getDb } from "@/lib/db";
import { MIGRATIONS } from "@/lib/db/migrations";
import type { Extraction } from "@/lib/pdf/schema";
import { applyAnalysisCategory, createCategory, deleteCategory, descendantIds, listCategories, listRecords, moveCategory, RecordError, renameCategory, setPaperCategory } from "@/lib/records";
import { savePaper } from "@/lib/storage/papers";

const pdf = (n: number) => Buffer.from(`%PDF-1.4\n% paper ${n}\n%%EOF\n`);
const extraction: Extraction = {
  fileName: "p.pdf", sensitive: false, pageCount: 1, totalMs: 1,
  pages: [{ page: 1, width: 612, height: 792, source: "text", text: "A long enough line of text for the test paper", charCount: 40, script: "en", boxes: [], ms: 1 }],
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-tree-"));
  process.env.PAPER_DATA_DIR = dir;
});
afterEach(async () => {
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("category tree", () => {
  it("builds routes, depths and counts, parents first, and reuses existing levels", async () => {
    const leaf = createCategory("배터리 > 양극재 > 삼원계");
    expect(leaf).toMatchObject({ name: "삼원계", path: "배터리 › 양극재 › 삼원계", depth: 2 });
    createCategory("리튬인산철", listCategories().find((c) => c.name === "양극재")!.id);
    createCategory("배터리 › 음극재");
    expect(createCategory("배터리 > 양극재 > 삼원계").id).toBe(leaf.id);
    const id = (await savePaper(pdf(1), extraction)).id;
    setPaperCategory(id, leaf.id);
    const all = listCategories();
    expect(all.map((c) => c.path)).toEqual(["배터리", "배터리 › 양극재", "배터리 › 양극재 › 리튬인산철", "배터리 › 양극재 › 삼원계", "배터리 › 음극재"]);
    expect(all.find((c) => c.name === "삼원계")).toMatchObject({ count: 1, total: 1, parentId: all[1].id });
    expect(all.find((c) => c.name === "양극재")).toMatchObject({ count: 0, total: 1 });
    expect(all.find((c) => c.name === "배터리")).toMatchObject({ count: 0, total: 1, depth: 0 });
  });

  it("allows the same name under different parents but not twice under one (any case)", () => {
    createCategory("배터리 > 기타");
    createCategory("연료전지 > 기타");
    expect(listCategories().filter((c) => c.name === "기타")).toHaveLength(2);
    const cell = listCategories().find((c) => c.name === "연료전지")!;
    createCategory("Misc", cell.id);
    expect(() => renameCategory(listCategories().find((c) => c.path === "연료전지 › 기타")!.id, "misc")).toThrow(/이미 있습니다/);
    expect(() => createCategory("a > b > c > d > e")).toThrow(/4단계/);
    expect(() => createCategory("x", 9999)).toThrow(RecordError);
  });

  it("includes the papers of every sub-category when filtering by a category", async () => {
    const parent = createCategory("배터리 > 양극재");
    const child = createCategory("삼원계", parent.id);
    const other = createCategory("연료전지");
    const a = (await savePaper(pdf(1), extraction)).id;
    const b = (await savePaper(pdf(2), extraction)).id;
    const c = (await savePaper(pdf(3), extraction)).id;
    setPaperCategory(a, parent.id);
    setPaperCategory(b, child.id);
    setPaperCategory(c, other.id);
    expect(listRecords({ categoryId: parent.id }).map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(listRecords({ categoryId: child.id }).map((r) => r.id)).toEqual([b]);
    expect(listRecords().find((r) => r.id === b)).toMatchObject({ categoryName: "삼원계", categoryPath: "배터리 › 양극재 › 삼원계" });
    expect(descendantIds(parent.id).sort()).toEqual([parent.id, child.id].sort());
  });

  it("moves a branch, and refuses cycles, clashes and too deep trees", () => {
    const a = createCategory("A > B > C");
    const b = listCategories().find((c) => c.name === "B")!;
    const top = createCategory("Top");
    expect(moveCategory(b.id, top.id).path).toBe("Top › B");
    expect(listCategories().find((c) => c.name === "C")!.path).toBe("Top › B › C");
    expect(() => moveCategory(top.id, b.id)).toThrow(/하위로는/);
    expect(() => moveCategory(top.id, top.id)).toThrow(RecordError);
    createCategory("B"); // a top-level B
    expect(() => moveCategory(listCategories().find((c) => c.path === "Top › B")!.id, null)).toThrow(/이미 있습니다/);
    createCategory("Deep > D2 > D3");
    expect(() => moveCategory(top.id, listCategories().find((c) => c.name === "D3")!.id)).toThrow(/4단계/);
    expect(a.path).toBe("A › B › C");
    expect(moveCategory(listCategories().find((c) => c.path === "Top › B")!.id, listCategories().find((c) => c.name === "A")!.id).path).toBe("A › B");
  });

  it("will not delete a category that has sub-categories; its papers become uncategorised when it is deleted", async () => {
    const leaf = createCategory("P > Q");
    const parent = listCategories().find((c) => c.name === "P")!;
    expect(() => deleteCategory(parent.id)).toThrow(/하위 카테고리/);
    const id = (await savePaper(pdf(1), extraction)).id;
    setPaperCategory(id, leaf.id);
    expect(deleteCategory(leaf.id)).toBe(true);
    expect(listRecords()[0].categoryId).toBeNull();
    expect(deleteCategory(parent.id)).toBe(true);
  });

  it("matches the model's choice by route, or by a bare name only when it is unique", async () => {
    createCategory("배터리 > 양극재 > 삼원계");
    createCategory("배터리 > 음극재");
    createCategory("연료전지 > 음극재");
    const a = (await savePaper(pdf(1), extraction)).id;
    expect(applyAnalysisCategory(a, "배터리 > 양극재 > 삼원계")).toBe(true);
    expect(listRecords()[0].categoryPath).toBe("배터리 › 양극재 › 삼원계");
    const b = (await savePaper(pdf(2), extraction)).id;
    expect(applyAnalysisCategory(b, "음극재")).toBe(false); // two of them: not guessed
    expect(applyAnalysisCategory(b, "삼원계")).toBe(true); // only one
    const c = (await savePaper(pdf(3), extraction)).id;
    expect(applyAnalysisCategory(c, "없는 분류 > 어딘가")).toBe(false);
  });
});

describe("migration 5 (categories become a tree)", () => {
  it("keeps every category and every paper's category when upgrading an existing database", async () => {
    const file = path.join(dir, "app.db");
    mkdirSync(dir, { recursive: true });
    const old = new Database(file);
    old.pragma("foreign_keys = ON");
    for (let i = 0; i < 4; i++) old.exec(MIGRATIONS[i]);
    old.pragma("user_version = 4");
    old.prepare("INSERT INTO categories (id, name, created_at) VALUES (1, '로봇', 'x'), (2, 'Vision', 'x')").run();
    old.prepare("INSERT INTO papers (id, sha256, file_name, size_bytes, page_count, category_id, created_at, updated_at) VALUES ('a'||hex(randomblob(11)), 's', 'a.pdf', 1, 1, 2, 'x', 'x')").run();
    old.close();

    const db = getDb(); // opens the file and runs migration 5
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    expect(listCategories().map((c) => [c.id, c.name, c.parentId]).sort()).toEqual([[1, "로봇", null], [2, "Vision", null]]);
    expect(db.prepare("SELECT category_id FROM papers").get()).toEqual({ category_id: 2 });
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1); // switched back on
    expect((db.pragma("foreign_key_check") as unknown[]).length).toBe(0);
    createCategory("Vision > 하위"); // the tree works on the migrated table
    expect(() => db.prepare("INSERT INTO categories (name, parent_id, created_at) VALUES ('vision', NULL, 'x')").run()).toThrow(/UNIQUE/);
  });
});
