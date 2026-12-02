import type { TextBox } from "../schema";

export type OcrLine = TextBox & { confidence: number };

export type OcrResult = {
  text: string;
  /** Mean confidence, 0-100. */
  confidence: number;
  /** Line boxes in image pixels (the caller converts them to PDF points). */
  lines: OcrLine[];
};

export interface OcrEngine {
  langs: string[];
  recognize(image: HTMLCanvasElement): Promise<OcrResult>;
  setLangs(langs: string[]): Promise<void>;
  terminate(): Promise<void>;
}

/**
 * Tesseract running in a Web Worker. The worker script, the WebAssembly core and the language data all come
 * from /vendor (copied from node_modules), so no request leaves the machine. Absolute URLs are required
 * because the worker is started from a blob.
 */
export async function createOcrEngine(langs: string[]): Promise<OcrEngine> {
  const { createWorker } = await import("tesseract.js");
  const base = `${window.location.origin}/vendor/tesseract`;
  const worker = await createWorker(langs, 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: `${base}/core`,
    langPath: `${base}/lang`,
    gzip: true,
    cacheMethod: "none",
  });
  let current = [...langs];

  return {
    get langs() {
      return current;
    },
    async recognize(image) {
      const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
      const lines: OcrLine[] = [];
      for (const block of data.blocks ?? []) {
        for (const para of block.paragraphs) {
          for (const line of para.lines) {
            const str = line.text.replace(/\s+$/g, "");
            if (!str.trim()) continue;
            lines.push({
              str,
              x: line.bbox.x0,
              y: line.bbox.y0,
              w: line.bbox.x1 - line.bbox.x0,
              h: line.bbox.y1 - line.bbox.y0,
              confidence: line.confidence,
            });
          }
        }
      }
      return { text: data.text, confidence: data.confidence, lines };
    },
    async setLangs(next) {
      if (next.join("+") === current.join("+")) return;
      await worker.reinitialize(next.join("+"), 1);
      current = [...next];
    },
    async terminate() {
      await worker.terminate();
    },
  };
}
