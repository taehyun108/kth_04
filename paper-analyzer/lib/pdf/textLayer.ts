import type { PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { PageResult, TextBox } from "./schema";
import { composeText, countChars, detectScript } from "./text";

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Reads one page's text layer into text plus positioned boxes (PDF points, origin top-left). Works in the browser and in Node. */
export async function readTextLayer(page: PDFPageProxy, pageNumber: number): Promise<PageResult> {
  const t0 = performance.now();
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter((i): i is TextItem => "str" in i);

  const boxes: TextBox[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    // Box from the four corners of the text run, so rotated text (tick labels at 45 or 90 degrees) gets a tight box.
    const [a, b, c, d, e, f] = it.transform;
    const lenU = Math.hypot(a, b) || 1;
    const lenV = Math.hypot(c, d) || 1;
    const ux = (a / lenU) * it.width;
    const uy = (b / lenU) * it.width;
    const vx = (c / lenV) * it.height;
    const vy = (d / lenV) * it.height;
    const corners = [
      [e, f],
      [e + ux, f + uy],
      [e + vx, f + vy],
      [e + ux + vx, f + uy + vy],
    ].map(([x, y]) => viewport.convertToViewportPoint(x, y) as [number, number]);
    const xs = corners.map((q) => q[0]);
    const ys = corners.map((q) => q[1]);
    const x1 = Math.min(...xs);
    const y1 = Math.min(...ys);
    const x2 = Math.max(...xs);
    const y2 = Math.max(...ys);
    boxes.push({
      str: it.str,
      x: round1(x1),
      y: round1(y1),
      w: round1(x2 - x1),
      h: round1(y2 - y1),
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

