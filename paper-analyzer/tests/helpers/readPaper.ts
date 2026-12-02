import { readFileSync } from "node:fs";
import path from "node:path";
import type { PageResult } from "@/lib/pdf/schema";
import { readTextLayer } from "@/lib/pdf/textLayer";

const root = path.join(__dirname, "..", "..");

/** Reads every page of a PDF the way the browser does (text layer + positioned boxes), but in Node. */
export async function readPaper(pdfPath: string): Promise<PageResult[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(readFileSync(pdfPath)),
    cMapUrl: path.join(root, "node_modules/pdfjs-dist/cmaps") + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(root, "node_modules/pdfjs-dist/standard_fonts") + path.sep,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages: PageResult[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    // The legacy build's page proxy is structurally the same type as the browser's.
    pages.push(await readTextLayer(await doc.getPage(n) as never, n));
  }
  await task.destroy();
  return pages;
}
