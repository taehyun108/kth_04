import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { writeAtomic } from "./papers";
import { getPaper } from "./papers";
import { paperDir } from "./paths";

export const FIGURE_ID_RE = /^[a-z0-9-]{1,24}$/;
export const MAX_FIGURE_BYTES = 15 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export class FigureError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

export const figureInputSchema = z.object({
  id: z.string().regex(FIGURE_ID_RE),
  kind: z.enum(["figure", "table"]),
  number: z.number().int().min(0).max(999).nullable(),
  label: z.string().min(1).max(40),
  page: z.number().int().min(1).max(5000),
  x: z.number().finite(),
  y: z.number().finite(),
  w: z.number().positive().finite(),
  h: z.number().positive().finite(),
  caption: z.string().max(1000).default(""),
  source: z.enum(["auto", "manual"]),
});
export type FigureInput = z.infer<typeof figureInputSchema>;
export type FigureRecord = FigureInput & { paperId: string };

type Row = { id: string; paper_id: string; kind: "figure" | "table"; number: number | null; label: string; page: number; x: number; y: number; w: number; h: number; caption: string; source: "auto" | "manual" };
const toRecord = (r: Row): FigureRecord => ({ id: r.id, paperId: r.paper_id, kind: r.kind, number: r.number, label: r.label, page: r.page, x: r.x, y: r.y, w: r.w, h: r.h, caption: r.caption, source: r.source });

const figuresDir = (paperId: string) => path.join(paperDir(paperId), "figures");
export const figureImagePath = (paperId: string, id: string) => {
  if (!FIGURE_ID_RE.test(id)) throw new FigureError("invalid figure id");
  return path.join(figuresDir(paperId), `${id}.png`);
};

function requirePaper(paperId: string) {
  if (!getPaper(paperId)) throw new FigureError("paper not found", 404);
}

function checkPng(buf: Buffer) {
  if (buf.length === 0 || buf.length > MAX_FIGURE_BYTES) throw new FigureError("image is empty or larger than 15 MB");
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) throw new FigureError("image must be a PNG");
}

export function getFigure(paperId: string, id: string): FigureRecord | null {
  const row = getDb().prepare("SELECT * FROM figures WHERE paper_id = ? AND id = ?").get(paperId, id) as Row | undefined;
  return row ? toRecord(row) : null;
}

export function listFigures(paperId: string): FigureRecord[] {
  const rows = getDb().prepare("SELECT * FROM figures WHERE paper_id = ? ORDER BY page, y, id").all(paperId) as Row[];
  return rows.map(toRecord);
}

const insertSql = `INSERT INTO figures (id, paper_id, kind, number, label, page, x, y, w, h, caption, source)
  VALUES (@id, @paperId, @kind, @number, @label, @page, @x, @y, @w, @h, @caption, @source)
  ON CONFLICT(paper_id, id) DO UPDATE SET kind=@kind, number=@number, label=@label, page=@page, x=@x, y=@y, w=@w, h=@h, caption=@caption, source=@source`;

/**
 * Replaces the automatically found figures with a new set. Figures the user drew or adjusted (source "manual")
 * are never touched; an automatic figure whose id collides with a manual one is dropped.
 */
export async function replaceAutoFigures(paperId: string, items: FigureInput[], images: Map<string, Buffer>): Promise<FigureRecord[]> {
  requirePaper(paperId);
  const db = getDb();
  const manualIds = new Set((db.prepare("SELECT id FROM figures WHERE paper_id = ? AND source = 'manual'").all(paperId) as { id: string }[]).map((r) => r.id));
  const keep = items.filter((i) => i.source === "auto" && !manualIds.has(i.id));
  for (const i of keep) {
    const img = images.get(i.id);
    if (!img) throw new FigureError(`missing image for ${i.id}`);
    checkPng(img);
  }
  await mkdir(figuresDir(paperId), { recursive: true });
  for (const i of keep) await writeAtomic(figureImagePath(paperId, i.id), images.get(i.id)!);

  const stale = (db.prepare("SELECT id FROM figures WHERE paper_id = ? AND source = 'auto'").all(paperId) as { id: string }[]).map((r) => r.id).filter((id) => !keep.some((k) => k.id === id));
  db.transaction(() => {
    db.prepare("DELETE FROM figures WHERE paper_id = ? AND source = 'auto'").run(paperId);
    for (const i of keep) db.prepare(insertSql).run({ ...i, paperId });
  })();
  for (const id of stale) await rm(figureImagePath(paperId, id), { force: true });
  return listFigures(paperId);
}

/** Adds or updates one figure (used by the manual editor). The image is optional on update. */
export async function upsertFigure(paperId: string, item: FigureInput, png?: Buffer): Promise<FigureRecord> {
  requirePaper(paperId);
  const existing = getDb().prepare("SELECT 1 FROM figures WHERE paper_id = ? AND id = ?").get(paperId, item.id);
  if (!png && !existing) throw new FigureError("an image is required for a new figure");
  if (png) {
    checkPng(png);
    await mkdir(figuresDir(paperId), { recursive: true });
    await writeAtomic(figureImagePath(paperId, item.id), png);
  }
  getDb().prepare(insertSql).run({ ...item, paperId });
  return listFigures(paperId).find((f) => f.id === item.id)!;
}

export async function deleteFigure(paperId: string, id: string): Promise<boolean> {
  requirePaper(paperId);
  const res = getDb().prepare("DELETE FROM figures WHERE paper_id = ? AND id = ?").run(paperId, id);
  await rm(figureImagePath(paperId, id), { force: true });
  return res.changes > 0;
}

export async function readFigureImage(paperId: string, id: string): Promise<Buffer | null> {
  try {
    return await readFile(figureImagePath(paperId, id));
  } catch {
    return null;
  }
}

/** Next free id for a figure the user adds by hand. */
export function nextManualId(paperId: string): string {
  const ids = (getDb().prepare("SELECT id FROM figures WHERE paper_id = ? AND id LIKE 'man-%'").all(paperId) as { id: string }[]).map((r) => Number(r.id.slice(4)) || 0);
  return `man-${Math.max(0, ...ids) + 1}`;
}

export async function countFigureFiles(paperId: string): Promise<number> {
  try {
    return (await readdir(figuresDir(paperId))).filter((f) => f.endsWith(".png")).length;
  } catch {
    return 0;
  }
}
