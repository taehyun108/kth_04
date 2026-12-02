import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.join(__dirname, "..", "..");

/**
 * Text of the given 1-based pages as pdf.js reads it from a PDF's text layer (run in Node).
 * Used as ground truth when checking OCR of a scanned copy of the same pages.
 */
export async function pageTexts(pdfPath: string, pages: number[]): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: new Uint8Array(readFileSync(pdfPath)),
    cMapUrl: path.join(root, "node_modules/pdfjs-dist/cmaps") + path.sep,
    cMapPacked: true,
    standardFontDataUrl: path.join(root, "node_modules/pdfjs-dist/standard_fonts") + path.sep,
    verbosity: 0,
  });
  const doc = await task.promise;
  const out: string[] = [];
  for (const n of pages) {
    const content = await (await doc.getPage(n)).getTextContent();
    out.push(content.items.map((i) => ("str" in i ? i.str : "")).join(""));
  }
  await task.destroy();
  return out;
}
