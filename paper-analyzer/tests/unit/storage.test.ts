import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST, GET } from "@/app/api/papers/route";
import type { Extraction } from "@/lib/pdf/schema";
import { extractionSchema } from "@/lib/pdf/schema";
import { closeAllDbs, getDb } from "@/lib/db";
import { deletePaper, getPaper, listPapers, readPages, savePaper, InvalidPaperError } from "@/lib/storage/papers";

const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");

function extraction(overrides: Partial<Extraction> = {}): Extraction {
  return {
    fileName: "paper.pdf",
    sensitive: false,
    pageCount: 2,
    totalMs: 12,
    pages: [
      { page: 1, width: 612, height: 792, source: "text", text: "Hello world", charCount: 10, script: "en", boxes: [{ str: "Hello", x: 1, y: 2, w: 3, h: 4 }], ms: 5 },
      { page: 2, width: 612, height: 792, source: "ocr", text: "스캔", charCount: 2, script: "none", boxes: [], ms: 7, ocrLang: "kor+eng", ocrConfidence: 81 },
    ],
    ...overrides,
  };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-test-"));
  process.env.PAPER_DATA_DIR = dir;
});
afterEach(async () => {
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

describe("extractionSchema", () => {
  it("accepts a valid extraction", () => {
    expect(extractionSchema.safeParse(extraction()).success).toBe(true);
  });
  it("rejects pages that are out of order or miscounted", () => {
    const e = extraction();
    expect(extractionSchema.safeParse({ ...e, pageCount: 3 }).success).toBe(false);
    expect(extractionSchema.safeParse({ ...e, pages: [e.pages[1], e.pages[0]] }).success).toBe(false);
  });
  it("rejects an OCR confidence above 100", () => {
    const e = extraction();
    e.pages[1] = { ...e.pages[1], ocrConfidence: 120 };
    expect(extractionSchema.safeParse(e).success).toBe(false);
  });
});

describe("savePaper", () => {
  it("writes the original PDF and pages.json under an id derived from the content, and records the paper", async () => {
    const r = await savePaper(PDF, extraction());
    expect(r.duplicate).toBe(false);
    expect(r.id).toMatch(/^[0-9a-f]{24}$/);
    expect(r.meta).toMatchObject({ pageCount: 2, ocrPages: 1, sensitive: false, fileName: "paper.pdf" });
    const base = path.join(dir, "papers", r.id);
    expect((await readFile(path.join(base, "original.pdf"))).equals(PDF)).toBe(true);
    expect(JSON.parse(await readFile(path.join(base, "pages.json"), "utf8")).pages).toHaveLength(2);
  });

  it("keeps the original and replaces the extraction when the same PDF is saved again", async () => {
    const first = await savePaper(PDF, extraction());
    const second = await savePaper(PDF, extraction({ sensitive: true }));
    expect(second.id).toBe(first.id);
    expect(second.duplicate).toBe(true);
    expect(second.meta.savedAt).toBe(first.meta.savedAt);
    expect(second.meta.sensitive).toBe(true);
    expect(await listPapers()).toHaveLength(1);
  });

  it("rejects files that are not PDFs, empty files and malformed extractions", async () => {
    await expect(savePaper(Buffer.from("<html>nope</html>"), extraction())).rejects.toBeInstanceOf(InvalidPaperError);
    await expect(savePaper(Buffer.alloc(0), extraction())).rejects.toBeInstanceOf(InvalidPaperError);
    await expect(savePaper(PDF, { fileName: "x.pdf" })).rejects.toBeInstanceOf(InvalidPaperError);
    await expect(stat(path.join(dir, "papers"))).rejects.toThrow(); // nothing was written
  });

  it("never lets the file name influence where files are written", async () => {
    const r = await savePaper(PDF, extraction({ fileName: "../../etc/passwd" }));
    await expect(stat(path.join(dir, "papers", r.id, "original.pdf"))).resolves.toBeTruthy();
    await expect(stat(path.join(dir, "..", "etc"))).rejects.toThrow();
  });
});

describe("POST /api/papers", () => {
  function request(parts: Record<string, string | Blob>): Request {
    const form = new FormData();
    for (const [k, v] of Object.entries(parts)) form.set(k, v);
    return new Request("http://localhost/api/papers", { method: "POST", body: form });
  }

  it("stores a paper and lists it", async () => {
    const res = await POST(request({ pdf: new File([PDF], "p.pdf", { type: "application/pdf" }), extraction: JSON.stringify(extraction()) }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.id).toMatch(/^[0-9a-f]{24}$/);
    const list = await (await GET()).json();
    expect(list.papers).toHaveLength(1);
    expect(list.papers[0].id).toBe(body.id);
  });

  it("returns 200 for a duplicate and 400 for bad input", async () => {
    const good = { pdf: new File([PDF], "p.pdf"), extraction: JSON.stringify(extraction()) };
    expect((await POST(request(good))).status).toBe(201);
    expect((await POST(request({ pdf: new File([PDF], "p.pdf"), extraction: JSON.stringify(extraction()) }))).status).toBe(200);
    expect((await POST(request({ extraction: "{}" }))).status).toBe(400);
    expect((await POST(request({ pdf: new File([PDF], "p.pdf"), extraction: "not json" }))).status).toBe(400);
    expect((await POST(request({ pdf: new File(["<html>"], "p.pdf"), extraction: JSON.stringify(extraction()) }))).status).toBe(400);
  });
});

describe("database", () => {
  it("creates the schema once and records user_version", () => {
    const db = getDb();
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
    for (const t of ["papers", "analyses", "figures", "notes", "categories", "egress_log", "trend_cache", "future_reports", "settings"]) {
      expect(tables).toContain(t);
    }
    expect(db.pragma("user_version", { simple: true })).toBeGreaterThanOrEqual(1);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("deletes a paper with its rows and files", async () => {
    const { id } = await savePaper(PDF, extraction());
    const db = getDb();
    db.prepare("INSERT INTO notes (paper_id, relevant, memo, updated_at) VALUES (?, 1, 'x', 'now')").run(id);
    expect(await deletePaper(id)).toBe(true);
    expect(getPaper(id)).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS n FROM notes").get() as { n: number }).n).toBe(0);
    await expect(stat(path.join(dir, "papers", id))).rejects.toThrow();
    expect(await deletePaper(id)).toBe(false);
  });

  it("refuses ids that are not 24 hex characters", async () => {
    expect(getPaper("../../etc")).toBeNull();
    expect(await readPages("../x")).toBeNull();
    expect(await deletePaper("../x")).toBe(false);
  });

  it("reads back what was saved", async () => {
    const { id } = await savePaper(PDF, extraction());
    expect((await readPages(id))?.pages).toHaveLength(2);
  });
});
