import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { type Extraction, type PageResult, type TextBox } from "../schema";
import { composeText, countChars, detectScript, needsOcr, ocrBeatsTextLayer, ocrLangsFor } from "../text";
import { createOcrEngine, type OcrEngine } from "./ocr";
import { loadPdfjs, PDFJS_ASSETS } from "./pdfjs";

export type OcrMode = "auto" | "off" | "all";
/** "auto" probes the first scanned page with Korean+English+Chinese, then keeps the best two-pack set. */
export type OcrLangChoice = "auto" | "kor+eng" | "chi_sim+eng" | "chi_tra+eng" | "eng";

export type Progress = {
  phase: "load" | "text" | "ocr";
  page: number;
  pageCount: number;
  ocrDone: number;
  ocrTotal: number;
  message: string;
};

export type ExtractOptions = {
  ocr: OcrMode;
  ocrLang: OcrLangChoice;
  /** Resolution used to render pages for OCR. 200 dpi is as accurate as 300 dpi in our measurements. */
  dpi?: number;
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
};

const PROBE_LANGS = ["kor", "eng", "chi_sim"];
const MAX_OCR_PIXELS = 4000; // longest side of the rendered page image
const round1 = (n: number) => Math.round(n * 10) / 10;

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
}

async function readTextLayer(page: PDFPageProxy, pageNumber: number): Promise<PageResult> {
  const t0 = performance.now();
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((i): i is TextItem => "str" in i);

  const boxes: TextBox[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [, , , , e, f] = it.transform;
    const [x1, y1] = viewport.convertToViewportPoint(e, f) as [number, number];
    const [x2, y2] = viewport.convertToViewportPoint(e + it.width, f + it.height) as [number, number];
    boxes.push({
      str: it.str,
      x: round1(Math.min(x1, x2)),
      y: round1(Math.min(y1, y2)),
      w: round1(Math.abs(x2 - x1)),
      h: round1(Math.abs(y2 - y1)),
    });
  }

  const text = composeText(items);
  return {
    page: pageNumber,
    width: round1(viewport.width),
    height: round1(viewport.height),
    source: "text",
    text,
    charCount: countChars(text),
    script: detectScript(text),
    boxes,
    ms: Math.round(performance.now() - t0),
  };
}

async function renderForOcr(page: PDFPageProxy, dpi: number) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(dpi / 72, MAX_OCR_PIXELS / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return { canvas, scale };
}

/**
 * Reads every page of a PDF: first from its text layer, then runs OCR on pages that have (almost) no text.
 * Everything happens in the browser; nothing is sent anywhere.
 */
export async function extractPdf(
  bytes: ArrayBuffer,
  fileName: string,
  sensitive: boolean,
  opts: ExtractOptions,
): Promise<Extraction> {
  const t0 = performance.now();
  const { signal, onProgress } = opts;
  const dpi = opts.dpi ?? 200;
  const report = (p: Partial<Progress> & Pick<Progress, "phase" | "message">) =>
    onProgress?.({ page: 0, pageCount: 0, ocrDone: 0, ocrTotal: 0, ...p });

  report({ phase: "load", message: "PDF를 여는 중" });
  const pdfjs = await loadPdfjs();
  // pdf.js takes ownership of the buffer it is given, so hand it a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), ...PDFJS_ASSETS, verbosity: 0 });
  signal?.addEventListener("abort", () => void task.destroy(), { once: true });
  const doc = await task.promise;
  const pageCount = doc.numPages;
  let engine: OcrEngine | undefined;

  try {
    const pages: PageResult[] = [];
    for (let n = 1; n <= pageCount; n++) {
      throwIfAborted(signal);
      report({ phase: "text", page: n, pageCount, message: `글자 계층 읽는 중 (${n}/${pageCount}쪽)` });
      const page = await doc.getPage(n);
      pages.push(await readTextLayer(page, n));
      page.cleanup();
    }

    const targets =
      opts.ocr === "off" ? [] : opts.ocr === "all" ? pages.map((p) => p.page) : pages.filter((p) => needsOcr(p.charCount)).map((p) => p.page);

    if (targets.length > 0) {
      throwIfAborted(signal);
      const auto = opts.ocrLang === "auto";
      let locked = !auto;
      const startLangs = auto ? PROBE_LANGS : opts.ocrLang.split("+");
      report({ phase: "ocr", pageCount, ocrTotal: targets.length, message: "OCR 엔진을 준비하는 중" });
      engine = await createOcrEngine(startLangs);

      let done = 0;
      for (const n of targets) {
        throwIfAborted(signal);
        report({ phase: "ocr", page: n, pageCount, ocrDone: done, ocrTotal: targets.length, message: `OCR 중 (${n}쪽, ${done + 1}/${targets.length})` });
        const t1 = performance.now();
        const page = await doc.getPage(n);
        const { canvas, scale } = await renderForOcr(page, dpi);
        page.cleanup();
        const r = await engine.recognize(canvas);
        canvas.width = canvas.height = 0; // free the bitmap
        throwIfAborted(signal);

        const usedLangs = engine.langs.join("+");
        const script = detectScript(r.text);
        const text = r.text.trim();
        const existing = pages[n - 1];
        // Keep the exact text layer unless OCR found clearly more (see ocrBeatsTextLayer).
        if (ocrBeatsTextLayer(existing.charCount, countChars(text))) {
          pages[n - 1] = {
            ...existing,
            source: "ocr",
            text,
            charCount: countChars(text),
            script,
            boxes: r.lines.map((l) => ({ str: l.str, x: round1(l.x / scale), y: round1(l.y / scale), w: round1(l.w / scale), h: round1(l.h / scale) })),
            ms: existing.ms + Math.round(performance.now() - t1),
            ocrLang: usedLangs,
            ocrConfidence: Math.max(0, Math.min(100, Math.round(r.confidence))),
          };
        }

        // Auto mode: after the first page with a recognisable script, switch to the best two-pack set.
        if (!locked && (script === "ko" || script === "zh" || script === "en")) {
          await engine.setLangs(ocrLangsFor(script));
          locked = true;
        }
        done++;
        report({ phase: "ocr", page: n, pageCount, ocrDone: done, ocrTotal: targets.length, message: `OCR 완료 (${done}/${targets.length})` });
      }
    }

    return { fileName, sensitive, pageCount, pages, totalMs: Math.round(performance.now() - t0) };
  } finally {
    await engine?.terminate();
    await task.destroy();
  }
}
