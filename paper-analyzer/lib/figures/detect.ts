import type { PageResult, TextBox } from "@/lib/pdf/schema";

export type FigureKind = "figure" | "table";
export type Rect = { x: number; y: number; w: number; h: number };
export type Layout = "full" | "left" | "right";

export type LabelScript = "latin" | "zh" | "ko";

export type Candidate = {
  id: string;
  kind: FigureKind;
  number: number;
  /** The label as the paper writes it: "Figure 3", "Table 2", "图 3", "표 1". */
  label: string;
  script: LabelScript;
  page: number;
  caption: string;
  captionRect: Rect;
  /** Where the figure/table most likely is, in PDF points (origin top-left), before looking at pixels. */
  region: Rect;
  /** The other side of the caption, tried when the first region turns out to be empty. */
  alt: Rect | null;
  /** The same area stretched over both columns, used when the drawing runs into the edge of `region`. Null when the other column has text there. */
  wide: Rect | null;
  /** Rows of text-layer text inside `region`, so a heading or a stray sentence above a picture can be told apart from the picture. */
  textRows: Rect[];
  layout: Layout;
};

type Seg = Rect & { text: string; chars: number; row: number; rowSegs: number };

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50 };
function romanToInt(s: string): number {
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const v = ROMAN[s[i].toUpperCase()] ?? 0;
    const next = ROMAN[s[i + 1]?.toUpperCase()] ?? 0;
    total += v < next ? -v : v;
  }
  return total;
}

// "Fig. 3.", "Figure 3:", "TABLE I", "图 3", "表3", "그림 3.", "표 2"
const CAPTION_RE =
  /^\s*(?:(fig(?:ure)?s?|table|tab)\s*\.?\s*([0-9]{1,3}|[IVXL]{1,6})(?![A-Za-z0-9])|(图|圖|表)\s*([0-9]{1,3})|(그림|표)\s*([0-9]{1,3}))/i;

export function parseCaption(text: string): { kind: FigureKind; number: number; label: string; script: LabelScript; rest: string } | null {
  const m = CAPTION_RE.exec(text);
  if (!m) return null;
  let kind: FigureKind;
  let numRaw: string;
  let script: LabelScript;
  let word: string;
  if (m[1]) {
    kind = /^tab/i.test(m[1]) ? "table" : "figure";
    numRaw = m[2];
    script = "latin";
    word = kind === "figure" ? "Figure" : "Table";
  } else if (m[3]) {
    kind = m[3] === "图" || m[3] === "圖" ? "figure" : "table";
    numRaw = m[4];
    script = "zh";
    word = m[3];
  } else {
    kind = m[5] === "그림" ? "figure" : "table";
    numRaw = m[6];
    script = "ko";
    word = m[5];
  }
  const roman = /^[IVXL]+$/i.test(numRaw);
  if (roman && !m[1]?.match(/^tab/i) && !/^table$/i.test(m[1] ?? "")) return null; // Roman numerals only for tables
  const number = roman ? romanToInt(numRaw) : Number(numRaw);
  if (!number) return null;
  const rest = text.slice(m[0].length);
  return { kind, number, label: `${word} ${number}`, script, rest };
}

/** A caption has a delimiter after the label ("Fig. 3." / "图 3：") or nothing after it ("TABLE I"). In-text "Fig. 3 shows ..." has neither. */
function looksLikeCaption(rest: string, isLatin: boolean): boolean {
  const r = rest.trimStart();
  if (r === "") return true;
  // Chinese and Korean body text also starts sentences with "表 1 列出..." / "그림 1은", so they need a delimiter too.
  void isLatin;
  return /^[.:：．。\-–—|]/.test(r);
}

function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Groups positioned text pieces into rows by height, then splits rows into segments at wide horizontal gaps (columns, table cells). */
export function buildSegments(boxes: TextBox[]): Seg[] {
  // Vertical or steeply rotated text (axis titles) says nothing about line structure; the pixel check covers it.
  const items = boxes
    .filter((b) => b.str.trim() && b.w > 0 && b.h > 0 && !(b.h > 2.5 * b.w && b.str.trim().length > 2))
    .map((b) => ({ ...b, cy: b.y + b.h / 2 }));
  items.sort((a, b) => a.cy - b.cy || a.x - b.x);

  const rows: (typeof items)[] = [];
  let rowCy = 0;
  let rowH = 0;
  for (const it of items) {
    const row = rows[rows.length - 1];
    // Heights are clamped: one tall box (a rotated label) must not pull neighbouring lines into the same row.
    if (row && Math.abs(it.cy - rowCy) <= 0.5 * Math.max(Math.min(it.h, 14), Math.min(rowH, 14))) {
      row.push(it);
      rowCy = (rowCy * (row.length - 1) + it.cy) / row.length;
      rowH = Math.max(rowH, Math.min(it.h, 14));
    } else {
      rows.push([it]);
      rowCy = it.cy;
      rowH = it.h;
    }
  }

  const segs: Seg[] = [];
  rows.forEach((row, rowIndex) => {
    row.sort((a, b) => a.x - b.x);
    const groups: (typeof row)[] = [];
    for (const it of row) {
      const g = groups[groups.length - 1];
      const prev = g?.[g.length - 1];
      if (g && prev && it.x - (prev.x + prev.w) <= Math.max(7, 0.7 * Math.max(prev.h, it.h))) g.push(it);
      else groups.push([it]);
    }
    for (const g of groups) {
      let text = "";
      let rect: Rect | null = null;
      g.forEach((it, i) => {
        const prev = g[i - 1];
        if (prev && it.x - (prev.x + prev.w) > 0.5 && !text.endsWith(" ") && !it.str.startsWith(" ")) text += " ";
        text += it.str;
        const r = { x: it.x, y: it.y, w: it.w, h: it.h };
        rect = rect ? union(rect, r) : r;
      });
      text = text.replace(/\s+/g, " ").trim();
      segs.push({ ...rect!, text, chars: text.replace(/\s/g, "").length, row: rowIndex, rowSegs: groups.length });
    }
  });
  return segs;
}

/**
 * A paragraph line: wide for its column and made of dense text. Judged by width, not character count, because a line of
 * Korean or Chinese holds far fewer characters than an English line of the same width.
 */
function isBodyLine(s: Seg, minWidth: number): boolean {
  return s.rowSegs <= 3 && s.chars >= 12 && s.w >= minWidth && s.chars / s.w >= 0.06;
}

const overlapsX = (s: Rect, col: { x0: number; x1: number }) => s.x + s.w > col.x0 + 1 && s.x < col.x1 - 1;

type Span = { x0: number; x1: number };
type Columns = { twoColumn: boolean; left: Span; right: Span; full: Span };

const isBodySeg = (s: Seg, pageWidth: number) => s.rowSegs <= 2 && s.chars >= 12 && s.w >= 0.28 * pageWidth && s.chars / s.w >= 0.06;

/** Column layout of one page, judged from its paragraph lines. `bodyLines` says how much evidence there was. */
export function detectColumns(segs: Seg[], pageWidth: number): Columns & { bodyLines: number } {
  const body = segs.filter((s) => isBodySeg(s, pageWidth));
  // A left-column line starts in the left part of the page; short right-column lines must not count as left.
  const L = body.filter((s) => s.x < pageWidth * 0.4 && s.x + s.w <= pageWidth * 0.56);
  const R = body.filter((s) => s.x >= pageWidth * 0.44);
  const all = body.length ? body : segs;
  const full = {
    x0: all.length ? quantile(all.map((s) => s.x), 0.05) : pageWidth * 0.1,
    x1: all.length ? quantile(all.map((s) => s.x + s.w), 0.95) : pageWidth * 0.9,
  };
  const ext = (a: Seg[], d: Span) => (a.length ? { x0: quantile(a.map((s) => s.x), 0.1), x1: quantile(a.map((s) => s.x + s.w), 0.9) } : d);
  return {
    twoColumn: L.length >= 3 && R.length >= 3,
    left: ext(L, { x0: full.x0, x1: pageWidth / 2 }),
    right: ext(R, { x0: pageWidth / 2, x1: full.x1 }),
    full,
    bodyLines: body.length,
  };
}

/** Value at fraction q (0..1) of the sorted list. Used instead of min/max so a stray running head cannot move a column edge. */
function quantile(a: number[], q: number): number {
  const b = [...a].sort((x, y) => x - y);
  return b[Math.min(b.length - 1, Math.max(0, Math.round(q * (b.length - 1))))];
}

const median = (a: number[]) => {
  const b = [...a].sort((x, y) => x - y);
  return b.length ? b[Math.floor(b.length / 2)] : 0;
};

/**
 * A page full of figures has few paragraph lines, so its own layout is unreliable. Pages with enough text vote,
 * and the document-wide layout fills in for the rest.
 */
function documentColumns(infos: { cols: Columns & { bodyLines: number }; width: number }[]): Columns {
  const rich = infos.filter((i) => i.cols.bodyLines >= 8);
  const w = infos[0]?.width ?? 612;
  const two = rich.filter((i) => i.cols.twoColumn);
  const twoColumn = rich.length > 0 && two.length / rich.length >= 0.4;
  const pick = (f: (c: Columns) => number, from: typeof rich, fallback: number) => (from.length ? median(from.map((i) => f(i.cols))) : fallback);
  const base = twoColumn ? two : rich;
  return {
    twoColumn,
    full: { x0: pick((c) => c.full.x0, rich, w * 0.1), x1: pick((c) => c.full.x1, rich, w * 0.9) },
    left: { x0: pick((c) => c.left.x0, base, w * 0.1), x1: pick((c) => c.left.x1, base, w * 0.48) },
    right: { x0: pick((c) => c.right.x0, base, w * 0.52), x1: pick((c) => c.right.x1, base, w * 0.9) },
  };
}

function captionLayout(s: Seg, cols: Columns, pageWidth: number): Layout {
  if (!cols.twoColumn) return "full";
  if (s.x < pageWidth * 0.42 && s.x + s.w > pageWidth * 0.58) return "full";
  return s.x + s.w / 2 < pageWidth / 2 ? "left" : "right";
}

/** Continuation lines of a (possibly wrapped) caption: tight leading, same column, not tabular. */
function captionBlock(cap: Seg, segs: Seg[], col: { x0: number; x1: number }): { text: string; rect: Rect } {
  let text = cap.text;
  let rect: Rect = { x: cap.x, y: cap.y, w: cap.w, h: cap.h };
  const below = segs.filter((s) => s.y > cap.y + cap.h * 0.5 && overlapsX(s, col)).sort((a, b) => a.y - b.y);
  for (const s of below) {
    const gap = s.y - (rect.y + rect.h);
    // A wrapped caption line starts where the caption starts (or is about as wide); a table row beginning
    // far to the right under a caption is not part of it.
    const alignedWithCaption = Math.abs(s.x - cap.x) <= 24 || s.w >= 0.6 * cap.w;
    if (gap > 0.75 * cap.h || s.rowSegs > 2 || parseCaption(s.text) || !alignedWithCaption) break;
    if (s.chars < 3) break;
    text += ` ${s.text}`;
    rect = union(rect, s);
    if (text.length > 600) break;
  }
  return { text, rect };
}

const MIN_REGION_H = 14;

type Barrier = { top: number; bottom: number; x0: number; x1: number };

function regionAbove(capTop: number, col: Span, segs: Seg[], barriers: Barrier[], isBody: (s: Seg) => boolean): Rect | null {
  const bottoms = [
    ...segs.filter((s) => s.y + s.h <= capTop + 1 && overlapsX(s, col) && isBody(s)).map((s) => s.y + s.h),
    // Another figure's or table's caption ends the area that belongs to this one.
    ...barriers.filter((b) => b.bottom <= capTop + 1 && b.x1 > col.x0 + 1 && b.x0 < col.x1 - 1).map((b) => b.bottom),
  ];
  // With no text above, the picture may start at the very top of the page; a running head there is trimmed later.
  const top = bottoms.length ? Math.max(...bottoms) + 2 : 0;
  const h = capTop - 2 - top;
  return h >= MIN_REGION_H ? { x: col.x0, y: top, w: col.x1 - col.x0, h } : null;
}

function regionBelow(capBottom: number, col: Span, segs: Seg[], barriers: Barrier[], pageH: number, isBody: (s: Seg) => boolean): Rect | null {
  const rows = new Map<number, Seg[]>();
  for (const s of segs) if (s.y >= capBottom - 1 && overlapsX(s, col)) rows.set(s.row, [...(rows.get(s.row) ?? []), s]);
  const ordered = [...rows.values()].sort((a, b) => a[0].y - b[0].y);
  const nextBarrier = Math.min(
    Infinity,
    ...barriers.filter((b) => b.top >= capBottom - 1 && b.x1 > col.x0 + 1 && b.x0 < col.x1 - 1).map((b) => b.top),
  );
  let bottom = capBottom;
  for (const row of ordered) {
    const top = Math.min(...row.map((s) => s.y));
    if (top >= nextBarrier - 1) break; // the next caption starts here
    if (top - bottom > 45) break; // a big gap: the table/figure is over
    if (row.some(isBody)) break;
    bottom = Math.max(bottom, ...row.map((s) => s.y + s.h));
  }
  // Without any text below (a picture), allow the space up to the next text row or the page's lower margin.
  if (bottom === capBottom) {
    const next = ordered[0];
    bottom = Math.min(next ? Math.min(...next.map((s) => s.y)) - 2 : pageH * 0.95, nextBarrier - 2);
  }
  const y = capBottom + 2;
  const h = bottom - y + 3; // room for descenders below the last text row
  return h >= MIN_REGION_H ? { x: col.x0, y, w: col.x1 - col.x0, h } : null;
}

/** Rows where the left and the right column both carry running text: what lies under a full-width table or figure. */
function twoColumnTextRows(segs: Seg[], cols: Columns, halfMin: number): Set<number> {
  const mid = (cols.left.x1 + cols.right.x0) / 2;
  const rows = new Set<number>();
  const left = new Set(segs.filter((s) => s.x + s.w <= mid + 2 && isBodyLine(s, halfMin)).map((s) => s.row));
  for (const s of segs) if (s.x >= mid - 2 && isBodyLine(s, halfMin) && left.has(s.row)) rows.add(s.row);
  return rows;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const ID_PREFIX = { figure: "fig", table: "tab" } as const;

/** Widen a region sideways a little: figures are often a few points wider than the text block. */
function widen(r: Rect, layout: Layout, pageWidth: number): Rect {
  const by = layout === "full" ? 14 : 4;
  const x0 = Math.max(0, r.x - by);
  const x1 = Math.min(pageWidth, r.x + r.w + by);
  return { ...r, x: x0, w: x1 - x0 };
}

/**
 * Finds figure and table captions in the pages' text boxes and guesses the area each caption refers to.
 * Figures are assumed to sit above their caption and tables below it (the common convention); the opposite side
 * is returned as `alt`. The browser later looks at the actual pixels to tighten or pick between them.
 */
export function detectFigures(pages: Pick<PageResult, "page" | "width" | "height" | "boxes">[]): Candidate[] {
  const infos = pages.map((p) => {
    const segs = buildSegments(p.boxes);
    return { page: p, segs, cols: detectColumns(segs, p.width), width: p.width };
  });
  const doc = documentColumns(infos);
  // Typical running-text size. Legends and axis labels are set smaller, which tells them apart from paragraph lines.
  const bodyHeight = (segs: Seg[], width: number) => {
    const hs = segs.filter((sg) => isBodySeg(sg, width)).map((sg) => sg.h);
    return hs.length >= 8 ? median(hs) : 0;
  };
  const pageHeights = infos.map((i) => bodyHeight(i.segs, i.width)).filter((h) => h > 0);
  const docBodyH = pageHeights.length ? median(pageHeights) : 0;
  const found: Candidate[] = [];

  for (const info of infos) {
    const { page, segs } = info;
    if (segs.length === 0) continue;
    const cols: Columns = info.cols.bodyLines >= 8 ? info.cols : doc;
    const bodyH = bodyHeight(segs, page.width) || docBodyH;

    // First pass: every caption on the page, so each can serve as the boundary of its neighbours.
    const captions: { seg: Seg; cap: NonNullable<ReturnType<typeof parseCaption>>; layout: Layout; block: { text: string; rect: Rect } }[] = [];
    for (const seg of segs) {
      const cap = parseCaption(seg.text);
      if (!cap || !looksLikeCaption(cap.rest, cap.script === "latin")) continue;
      const layout = captionLayout(seg, cols, page.width);
      const col = layout === "full" ? cols.full : layout === "left" ? cols.left : cols.right;
      captions.push({ seg, cap, layout, block: captionBlock(seg, segs, col) });
    }
    const barrierOf = (c: (typeof captions)[number]): Barrier => ({ top: c.seg.y, bottom: c.block.rect.y + c.block.rect.h, x0: c.block.rect.x, x1: c.block.rect.x + c.block.rect.w });

    for (const c of captions) {
      const col = c.layout === "full" ? cols.full : c.layout === "left" ? cols.left : cols.right;
      const barriers = captions.filter((o) => o !== c).map(barrierOf);
      // How wide a line must be to count as running text: half a column in a column, but across a full-width area
      // only lines spanning most of the text block (or a left+right pair of column lines) count; a diagram's labels do not.
      const halfMin = 0.5 * (cols.twoColumn ? Math.min(cols.left.x1 - cols.left.x0, cols.right.x1 - cols.right.x0) : cols.full.x1 - cols.full.x0);
      const minW = c.layout === "full" ? 0.5 * (cols.full.x1 - cols.full.x0) : halfMin;
      const pairs = cols.twoColumn ? twoColumnTextRows(segs, cols, halfMin) : new Set<number>();
      const bigEnough = (sg: Seg) => sg.h >= 0.88 * bodyH;
      const isBody = (sg: Seg) => bigEnough(sg) && (isBodyLine(sg, minW) || (c.layout === "full" && pairs.has(sg.row) && isBodyLine(sg, halfMin)));
      const bodyMinW = halfMin;
      const above = regionAbove(c.seg.y, col, segs, barriers, isBody);
      const below = regionBelow(c.block.rect.y + c.block.rect.h, col, segs, barriers, page.height, isBody);
      const preferAbove = c.cap.kind === "figure";
      const region = (preferAbove ? above ?? below : below ?? above) ?? null;
      if (!region) continue;
      const alt = (preferAbove ? (region === above ? below : above) : region === below ? above : below) ?? null;
      const prefix = c.cap.script === "latin" ? "" : `${c.cap.script}-`;

      const otherCol = c.layout === "left" ? cols.right : cols.left;
      const needsWide = cols.twoColumn && c.layout !== "full";
      const overlapsY = (r: Rect, s: Rect) => s.y + s.h > r.y && s.y < r.y + r.h;
      const blocked = segs.some((sg) => overlapsY(region, sg) && overlapsX(sg, otherCol) && !overlapsX(sg, col) && bigEnough(sg) && isBodyLine(sg, bodyMinW));
      const wide = needsWide && !blocked ? { x: Math.max(0, cols.full.x0 - 14), y: region.y, w: Math.min(page.width, cols.full.x1 + 14) - Math.max(0, cols.full.x0 - 14), h: region.h } : null;
      const rows = new Map<number, Rect>();
      for (const sg of segs) {
        if (sg.y + sg.h / 2 < region.y || sg.y + sg.h / 2 > region.y + region.h || !overlapsX(sg, { x0: region.x, x1: region.x + region.w })) continue;
        const r0 = rows.get(sg.row);
        rows.set(sg.row, r0 ? union(r0, sg) : { x: sg.x, y: sg.y, w: sg.w, h: sg.h });
      }

      found.push({
        id: `${ID_PREFIX[c.cap.kind]}-${prefix}${pad2(c.cap.number)}`,
        kind: c.cap.kind,
        number: c.cap.number,
        label: c.cap.label,
        script: c.cap.script,
        page: page.page,
        caption: c.block.text.replace(/\s+/g, " ").trim().slice(0, 600),
        captionRect: c.block.rect,
        region: widen(region, c.layout, page.width),
        alt: alt ? widen(alt, c.layout, page.width) : null,
        wide,
        textRows: [...rows.values()],
        layout: c.layout,
      });
    }
  }

  // One entry per label: prefer the one with the longest caption (a list of figures has only titles).
  const best = new Map<string, Candidate>();
  for (const c of found) {
    const prev = best.get(c.id);
    if (!prev || c.caption.length > prev.caption.length) best.set(c.id, c);
  }
  return [...best.values()].sort((a, b) => a.page - b.page || a.region.y - b.region.y);
}
