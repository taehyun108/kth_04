import type { PDFPageProxy } from "pdfjs-dist";
import { loadPdfjs, PDFJS_ASSETS } from "@/lib/pdf/browser/pdfjs";
import type { Candidate, Rect } from "../detect";
import { firstPictureBlock, inkBlocks, inkBounds } from "../raster";

/** 2.5 px per point is about 180 dpi: sharp enough to read axis labels, small enough to keep files light. */
const SCALE = 2.5;
const MAX_SIDE_PX = 4400;
const PAD_PT = 4;
const MIN_W_PT = 24;
const MIN_H_PT = 12;

export type CroppedFigure = {
  id: string;
  kind: "figure" | "table";
  number: number;
  label: string;
  page: number;
  caption: string;
  x: number;
  y: number;
  w: number;
  h: number;
  source: "auto";
  png: Blob;
  usedAlt: boolean;
};

export type CropReport = { figures: CroppedFigure[]; skipped: { id: string; reason: string }[] };

const toBlob = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png"));

const round1 = (n: number) => Math.round(n * 10) / 10;

async function renderPage(page: PDFPageProxy) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(SCALE, MAX_SIDE_PX / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  return { canvas, ctx, scale, widthPt: base.width, heightPt: base.height };
}

/** Cuts `rect` (PDF points) out of an already rendered page. */
async function cutOut(canvas: HTMLCanvasElement, scale: number, rect: Rect): Promise<Blob> {
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(rect.w * scale));
  out.height = Math.max(1, Math.round(rect.h * scale));
  out.getContext("2d")!.drawImage(canvas, rect.x * scale, rect.y * scale, rect.w * scale, rect.h * scale, 0, 0, out.width, out.height);
  const blob = await toBlob(out);
  out.width = out.height = 0;
  return blob;
}

const GAP_PT = 7; // blank space that separates a heading from a picture
const MAX_HEADING_PT = 22; // about two lines of text; a taller block at the top is more likely a legend

function tightenOnce(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  scale: number,
  region: Rect,
  textRows: Rect[],
): { rect: Rect; touchesSide: boolean } | null {
  const x0 = Math.max(0, Math.floor(region.x * scale));
  const y0 = Math.max(0, Math.floor(region.y * scale));
  const x1 = Math.min(canvas.width, Math.ceil((region.x + region.w) * scale));
  const y1 = Math.min(canvas.height, Math.ceil((region.y + region.h) * scale));
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const img = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
  const full = { x0: 0, y0: 0, x1: img.width, y1: img.height };
  let b = inkBounds(img.data, img.width, img.height, full);
  if (!b) return null;

  // Drop a heading or sentence sitting above the picture.
  const blocks = inkBlocks(img.data, img.width, img.height, { ...full, x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, Math.round(GAP_PT * scale));
  const rows = textRows.map((r) => ({ y0: (r.y - region.y) * scale, y1: (r.y + r.h - region.y) * scale }));
  const k = firstPictureBlock(blocks, rows, { minGap: Math.round(GAP_PT * scale), maxBlockHeight: Math.round(MAX_HEADING_PT * scale) });
  if (k > 0) b = inkBounds(img.data, img.width, img.height, { ...full, y0: blocks[k].y0 }) ?? b;

  const edge = 3;
  const touchesSide = b.x0 <= edge || b.x1 >= img.width - edge;
  // Pad a little, but never beyond the region: its limits are where the neighbouring text begins.
  const left = Math.max(region.x, (x0 + b.x0) / scale - PAD_PT);
  const top = Math.max(region.y, (y0 + b.y0) / scale - PAD_PT);
  const right = Math.min(region.x + region.w, (x0 + b.x1) / scale + PAD_PT);
  const bottom = Math.min(region.y + region.h, (y0 + b.y1) / scale + PAD_PT);
  const w = right - left;
  const h = bottom - top;
  if (w < MIN_W_PT || h < MIN_H_PT) return null;
  return { rect: { x: round1(left), y: round1(top), w: round1(w), h: round1(h) }, touchesSide };
}

/** Looks at the pixels in a guessed region and returns the box around what is actually drawn there, in points. */
function tighten(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, scale: number, region: Rect, c: Candidate): Rect | null {
  const first = tightenOnce(ctx, canvas, scale, region, c.textRows);
  // A drawing that runs into the side of the region (a wide table in one column) is retried across both columns.
  if (first?.touchesSide && c.wide && region === c.region) {
    const wide = tightenOnce(ctx, canvas, scale, c.wide, c.textRows);
    if (wide && wide.rect.w > first.rect.w * 1.08) return wide.rect;
  }
  return first?.rect ?? null;
}

/**
 * Turns detected captions into cropped images. For each candidate the guessed region is tried first, then the
 * other side of the caption; candidates where neither holds any drawing are skipped.
 */
export async function cropCandidates(
  pdfBytes: ArrayBuffer,
  candidates: Candidate[],
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<CropReport> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes.slice(0)), ...PDFJS_ASSETS, verbosity: 0 });
  const doc = await task.promise;
  const report: CropReport = { figures: [], skipped: [] };
  try {
    const byPage = new Map<number, Candidate[]>();
    for (const c of candidates) byPage.set(c.page, [...(byPage.get(c.page) ?? []), c]);
    let done = 0;
    for (const [pageNumber, list] of [...byPage].sort((a, b) => a[0] - b[0])) {
      if (opts.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const page = await doc.getPage(pageNumber);
      const { canvas, ctx, scale } = await renderPage(page);
      page.cleanup();
      for (const c of list) {
        let rect = tighten(ctx, canvas, scale, c.region, c);
        let usedAlt = false;
        if (!rect && c.alt) {
          rect = tighten(ctx, canvas, scale, c.alt, c);
          usedAlt = rect !== null;
        }
        if (!rect) {
          report.skipped.push({ id: c.id, reason: "nothing drawn near the caption" });
        } else {
          report.figures.push({
            id: c.id,
            kind: c.kind,
            number: c.number,
            label: c.label,
            page: c.page,
            caption: c.caption,
            ...rect,
            source: "auto",
            png: await cutOut(canvas, scale, rect),
            usedAlt,
          });
        }
        opts.onProgress?.(++done, candidates.length);
      }
      canvas.width = canvas.height = 0;
    }
    return report;
  } finally {
    await task.destroy();
  }
}

/** Crops exactly the rectangle the user drew (no pixel tightening) from one page. */
export async function cropRect(pdfBytes: ArrayBuffer, pageNumber: number, rect: Rect): Promise<{ png: Blob; rect: Rect }> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes.slice(0)), ...PDFJS_ASSETS, verbosity: 0 });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const { canvas, scale, widthPt, heightPt } = await renderPage(page);
    const x = Math.max(0, Math.min(widthPt - 1, rect.x));
    const y = Math.max(0, Math.min(heightPt - 1, rect.y));
    const clamped = { x: round1(x), y: round1(y), w: round1(Math.min(widthPt - x, rect.w)), h: round1(Math.min(heightPt - y, rect.h)) };
    const png = await cutOut(canvas, scale, clamped);
    canvas.width = canvas.height = 0;
    return { png, rect: clamped };
  } finally {
    await task.destroy();
  }
}

/** Renders a page for display in the editor. Returns the canvas size in points as well. */
export async function renderPageForView(pdfBytes: ArrayBuffer, pageNumber: number, scale: number) {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes.slice(0)), ...PDFJS_ASSETS, verbosity: 0 });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, viewport }).promise;
    return { canvas, widthPt: base.width, heightPt: base.height, pageCount: doc.numPages };
  } finally {
    await task.destroy();
  }
}

export function figuresToForm(figures: CroppedFigure[]): FormData {
  const form = new FormData();
  form.set(
    "figures",
    JSON.stringify(
      figures.map((f) => ({ id: f.id, kind: f.kind, number: f.number, label: f.label, page: f.page, x: f.x, y: f.y, w: f.w, h: f.h, caption: f.caption, source: f.source })),
    ),
  );
  for (const f of figures) form.set(`img:${f.id}`, f.png, `${f.id}.png`);
  return form;
}
