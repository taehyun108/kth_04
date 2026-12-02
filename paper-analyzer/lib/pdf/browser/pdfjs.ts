import type * as PdfJs from "pdfjs-dist";

let cached: Promise<typeof PdfJs> | undefined;

/**
 * pdf.js touches browser globals when imported, so it is loaded lazily and only in the browser.
 * The worker is bundled by Next.js; everything else (character maps, fonts, decoders) is served from /vendor.
 */
export function loadPdfjs(): Promise<typeof PdfJs> {
  cached ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    return m;
  });
  return cached;
}

/**
 * Local copies made by scripts/copy-vendor.mjs. The character maps matter: Chinese PDFs that do not embed
 * their fonts (Adobe-GB1) only yield text when pdf.js can load them.
 */
export const PDFJS_ASSETS = {
  cMapUrl: "/vendor/pdfjs/cmaps/",
  cMapPacked: true,
  standardFontDataUrl: "/vendor/pdfjs/standard_fonts/",
  wasmUrl: "/vendor/pdfjs/wasm/",
  iccUrl: "/vendor/pdfjs/iccs/",
} as const;
