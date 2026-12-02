import type { PDFPageProxy } from "pdfjs-dist";
import { type Extraction, type PageResult } from "../schema";
import { readTextLayer } from "../textLayer";
import { countChars, detectScript, needsOcr, ocrBeatsTextLayer, ocrLangsFor } from "../text";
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

/**
 * How many Tesseract workers to run. Each reads one page at a time on one core and holds its own copy of the
 * language data, so use about half the cores, at most three.
 */
function ocrWorkerCount(): number {
  const cores = typeof navigator === "undefined" ? 2 : navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(3, Math.floor(cores / 2)));
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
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
  const engines: OcrEngine[] = [];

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
      let langs = auto ? PROBE_LANGS : opts.ocrLang.split("+");
      report({ phase: "ocr", pageCount, ocrTotal: targets.length, message: "OCR 엔진을 준비하는 중" });
      const first = await createOcrEngine(langs);
      engines.push(first);
      report({ phase: "ocr", pageCount, ocrDone: 0, ocrTotal: targets.length, message: `OCR 중 (0/${targets.length}쪽 완료)` });

      let done = 0;
      /** Recognises one page and keeps the result if it beats the text layer. Returns the script it found. */
      const ocrPage = async (engine: OcrEngine, n: number) => {
        const t1 = performance.now();
        const page = await doc.getPage(n);
        const { canvas, scale } = await renderForOcr(page, dpi);
        page.cleanup();
        const r = await engine.recognize(canvas);
        canvas.width = canvas.height = 0; // free the bitmap
        throwIfAborted(signal);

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
            ocrLang: engine.langs.join("+"),
            ocrConfidence: Math.max(0, Math.min(100, Math.round(r.confidence))),
          };
        }
        done++;
        report({ phase: "ocr", page: n, pageCount, ocrDone: done, ocrTotal: targets.length, message: `OCR 중 (${done}/${targets.length}쪽 완료)` });
        return script;
      };

      const queue = [...targets];
      // Auto mode: read pages one at a time with all candidate languages until one shows its script, then keep
      // the best two-pack set for the rest.
      while (auto && queue.length > 0) {
        throwIfAborted(signal);
        const script = await ocrPage(first, queue.shift()!);
        if (script === "ko" || script === "zh" || script === "en") {
          langs = ocrLangsFor(script);
          await first.setLangs(langs);
          break;
        }
      }

      // The remaining pages are shared by several Tesseract workers (one page each at a time). Extra workers
      // start in the background while the first one keeps reading; one that fails to start is simply not used.
      let next = 0;
      let stop = false;
      const lane = async (engine: OcrEngine) => {
        try {
          while (!stop && next < queue.length) {
            throwIfAborted(signal);
            await ocrPage(engine, queue[next++]);
          }
        } catch (err) {
          stop = true;
          throw err;
        }
      };
      const extra = Math.max(0, Math.min(ocrWorkerCount() - 1, queue.length - 1));
      const lanes = [
        lane(first),
        ...Array.from({ length: extra }, () =>
          createOcrEngine(langs).then(
            (engine) => {
              engines.push(engine);
              return stop || next >= queue.length ? undefined : lane(engine);
            },
            () => undefined,
          ),
        ),
      ];
      const failed = (await Promise.allSettled(lanes)).find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (failed) throw failed.reason;
    }

    return { fileName, sensitive, pageCount, pages, totalMs: Math.round(performance.now() - t0) };
  } catch (err) {
    // Cancelling destroys the PDF task, so a page being rendered at that moment fails with pdf.js's own error.
    throwIfAborted(signal);
    throw err;
  } finally {
    await Promise.all(engines.map((e) => e.terminate()));
    await task.destroy();
  }
}
