import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractionSchema } from "@/lib/pdf/schema";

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
  savedAt: string;
  updatedAt: string;
};

export type SaveResult = { id: string; duplicate: boolean; meta: PaperMeta };

export function dataDir(): string {
  return process.env.PAPER_DATA_DIR ? path.resolve(process.env.PAPER_DATA_DIR) : path.join(process.cwd(), "data");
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

async function writeAtomic(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/**
 * Stores the original PDF and the extraction result under data/papers/<id>/.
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
  const dir = path.join(dataDir(), "papers", id);
  const duplicate = await exists(path.join(dir, "original.pdf"));
  await mkdir(dir, { recursive: true });

  let savedAt = new Date().toISOString();
  if (duplicate) {
    try {
      savedAt = (JSON.parse(await readFile(path.join(dir, "meta.json"), "utf8")) as PaperMeta).savedAt ?? savedAt;
    } catch {
      /* keep the new timestamp */
    }
  } else {
    await writeAtomic(path.join(dir, "original.pdf"), pdf);
  }

  const meta: PaperMeta = {
    id,
    sha256,
    fileName: extraction.fileName,
    sizeBytes: pdf.length,
    pageCount: extraction.pageCount,
    ocrPages: extraction.pages.filter((p) => p.source === "ocr").length,
    sensitive: extraction.sensitive,
    savedAt,
    updatedAt: new Date().toISOString(),
  };
  await writeAtomic(path.join(dir, "pages.json"), JSON.stringify(extraction));
  await writeAtomic(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return { id, duplicate, meta };
}

export async function listPapers(): Promise<PaperMeta[]> {
  const root = path.join(dataDir(), "papers");
  let ids: string[];
  try {
    ids = await readdir(root);
  } catch {
    return [];
  }
  const metas: PaperMeta[] = [];
  for (const id of ids) {
    try {
      metas.push(JSON.parse(await readFile(path.join(root, id, "meta.json"), "utf8")) as PaperMeta);
    } catch {
      /* skip folders without a readable meta.json */
    }
  }
  return metas.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
