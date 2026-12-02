import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDb, nowIso } from "@/lib/db";
import { z } from "zod";
import { extractionSchema, pageResultSchema, type Extraction } from "@/lib/pdf/schema";
import { dataDir, isPaperId, paperDir } from "./paths";

export { dataDir } from "./paths";

export const MAX_PDF_BYTES = 80 * 1024 * 1024;

export class InvalidPaperError extends Error {}

export type PaperMeta = {
  id: string;
  sha256: string;
  fileName: string;
  sizeBytes: number;
  pageCount: number;
  ocrPages: number;
  sensitive: boolean;
  title: string | null;
  authors: string | null;
  year: number | null;
  doi: string | null;
  language: string | null;
  categoryId: number | null;
  keywords: string[];
  savedAt: string;
  updatedAt: string;
};

export type SaveResult = { id: string; duplicate: boolean; meta: PaperMeta };

type PaperRow = {
  id: string;
  sha256: string;
  file_name: string;
  size_bytes: number;
  page_count: number;
  ocr_pages: number;
  sensitive: number;
  title: string | null;
  authors: string | null;
  year: number | null;
  doi: string | null;
  language: string | null;
  category_id: number | null;
  keywords: string;
  created_at: string;
  updated_at: string;
};

export function rowToMeta(r: PaperRow): PaperMeta {
  let keywords: string[] = [];
  try {
    keywords = JSON.parse(r.keywords);
  } catch {
    /* keep empty */
  }
  return {
    id: r.id,
    sha256: r.sha256,
    fileName: r.file_name,
    sizeBytes: r.size_bytes,
    pageCount: r.page_count,
    ocrPages: r.ocr_pages,
    sensitive: r.sensitive === 1,
    title: r.title,
    authors: r.authors,
    year: r.year,
    doi: r.doi,
    language: r.language,
    categoryId: r.category_id,
    keywords,
    savedAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function looksLikePdf(buf: Buffer): boolean {
  return buf.subarray(0, 1024).includes("%PDF-");
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

export async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/**
 * Stores the original PDF and the extraction result under data/papers/<id>/ and records the paper in the database.
 * The id comes from the PDF's SHA-256, never from user input, so it is safe to use in paths.
 * Saving the same PDF again keeps the original and replaces the extraction (e.g. after re-running OCR).
 */
export async function savePaper(pdf: Buffer, rawExtraction: unknown): Promise<SaveResult> {
  if (pdf.length === 0) throw new InvalidPaperError("PDF is empty");
  if (pdf.length > MAX_PDF_BYTES) throw new InvalidPaperError("PDF is larger than the 80 MB limit");
  if (!looksLikePdf(pdf)) throw new InvalidPaperError("File is not a PDF");

  const parsed = extractionSchema.safeParse(rawExtraction);
  if (!parsed.success) {
    throw new InvalidPaperError(`Invalid extraction: ${parsed.error.issues[0]?.message ?? "unknown"}`);
  }
  const extraction = parsed.data;

  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const id = sha256.slice(0, 24);
  const dir = paperDir(id);
  const duplicate = await exists(path.join(dir, "original.pdf"));
  await mkdir(dir, { recursive: true });
  if (!duplicate) await writeAtomic(path.join(dir, "original.pdf"), pdf);
  await writeAtomic(path.join(dir, "pages.json"), JSON.stringify(extraction));
  await writeAtomic(path.join(dir, "pages.light.json"), JSON.stringify({ pages: toLight(extraction.pages) }));

  const now = nowIso();
  const ocrPages = extraction.pages.filter((p) => p.source === "ocr").length;
  const db = getDb();
  db.prepare(
    `INSERT INTO papers (id, sha256, file_name, size_bytes, page_count, ocr_pages, sensitive, created_at, updated_at)
     VALUES (@id, @sha256, @fileName, @sizeBytes, @pageCount, @ocrPages, @sensitive, @now, @now)
     ON CONFLICT(id) DO UPDATE SET file_name = @fileName, page_count = @pageCount, ocr_pages = @ocrPages,
       sensitive = @sensitive, updated_at = @now`,
  ).run({ id, sha256, fileName: extraction.fileName, sizeBytes: pdf.length, pageCount: extraction.pageCount, ocrPages, sensitive: extraction.sensitive ? 1 : 0, now });

  return { id, duplicate, meta: getPaper(id)! };
}

export function getPaper(id: string): PaperMeta | null {
  if (!isPaperId(id)) return null;
  const row = getDb().prepare("SELECT * FROM papers WHERE id = ?").get(id) as PaperRow | undefined;
  return row ? rowToMeta(row) : null;
}

export async function listPapers(): Promise<PaperMeta[]> {
  const rows = getDb().prepare("SELECT * FROM papers ORDER BY updated_at DESC, id").all() as PaperRow[];
  return rows.map(rowToMeta);
}

async function readPagesFile(id: string): Promise<unknown> {
  if (!isPaperId(id)) return null;
  try {
    return JSON.parse(await readFile(path.join(paperDir(id), "pages.json"), "utf8"));
  } catch {
    return null;
  }
}

export async function readPages(id: string): Promise<Extraction | null> {
  const raw = await readPagesFile(id);
  const parsed = raw === null ? null : extractionSchema.safeParse(raw);
  return parsed?.success ? parsed.data : null;
}

// The page file holds the text positions of every word, which is most of its size. The paper screen only needs
// the text and how each page was read, so a light copy of those is written next to it (and rebuilt when missing,
// e.g. for papers saved by an earlier version).
const lightSchema = z.object({ pages: z.array(pageResultSchema.pick({ page: true, source: true, charCount: true, ocrConfidence: true, text: true })) });
export type PageSummary = Omit<z.infer<typeof lightSchema>["pages"][number], "text">;
type LightPages = z.infer<typeof lightSchema>["pages"];

const LIGHT_FILE = "pages.light.json";
const lightPath = (id: string) => path.join(paperDir(id), LIGHT_FILE);

const toLight = (pages: Extraction["pages"]): LightPages =>
  pages.map((p) => ({ page: p.page, source: p.source, charCount: p.charCount, ocrConfidence: p.ocrConfidence, text: p.text }));

async function readLight(id: string): Promise<LightPages | null> {
  if (!isPaperId(id)) return null;
  try {
    const parsed = lightSchema.safeParse(JSON.parse(await readFile(lightPath(id), "utf8")));
    if (parsed.success) return parsed.data.pages;
  } catch {
    /* missing or damaged: rebuilt below */
  }
  const full = await readPages(id);
  if (!full) return null;
  const pages = toLight(full.pages);
  await writeAtomic(lightPath(id), JSON.stringify({ pages })).catch(() => undefined); // a read-only disk only costs speed
  return pages;
}

/** How each page was read (text layer or OCR, confidence, length), without the text itself. */
export async function readPageSummaries(id: string): Promise<PageSummary[] | null> {
  const pages = await readLight(id);
  return pages?.map((p) => ({ page: p.page, source: p.source, charCount: p.charCount, ocrConfidence: p.ocrConfidence })) ?? null;
}

/** The text of every page, without positions. */
export async function readPageTexts(id: string): Promise<{ page: number; text: string }[] | null> {
  return (await readLight(id))?.map((p) => ({ page: p.page, text: p.text })) ?? null;
}

/** A tag that changes whenever the page text changes, for the browser to ask "still the same?" instead of downloading again. */
export async function pageTextsEtag(id: string): Promise<string | null> {
  if (!isPaperId(id)) return null;
  try {
    const st = await stat(path.join(paperDir(id), "pages.json"));
    return `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  } catch {
    return null;
  }
}

export function pdfPath(id: string): string {
  return path.join(paperDir(id), "original.pdf");
}

/** Removes the paper's database rows (analyses, figures, notes cascade) and every file stored for it. */
export async function deletePaper(id: string): Promise<boolean> {
  if (!isPaperId(id)) return false;
  const res = getDb().prepare("DELETE FROM papers WHERE id = ?").run(id);
  await rm(paperDir(id), { recursive: true, force: true });
  return res.changes > 0;
}

export const papersRoot = () => path.join(dataDir(), "papers");
