export type PxRect = { x0: number; y0: number; x1: number; y1: number };

/**
 * Tightest box around the "ink" (non-white pixels) inside `rect` of an RGBA image.
 * A row or column only counts when at least `minInk` pixels in it are dark, which ignores single specks and scan noise.
 * Returns null when there is nothing worth cropping.
 */
export function inkBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PxRect,
  opts: { threshold?: number; minInk?: number; minSize?: number } = {},
): PxRect | null {
  const threshold = opts.threshold ?? 215;
  const minInk = opts.minInk ?? 2;
  const minSize = opts.minSize ?? 8;
  const x0 = Math.max(0, Math.floor(rect.x0));
  const y0 = Math.max(0, Math.floor(rect.y0));
  const x1 = Math.min(width, Math.ceil(rect.x1));
  const y1 = Math.min(height, Math.ceil(rect.y1));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;

  const rowInk = new Uint32Array(y1 - y0);
  const colInk = new Uint32Array(x1 - x0);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] === 0) continue;
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (lum < threshold) {
        rowInk[y - y0]++;
        colInk[x - x0]++;
      }
    }
  }
  const first = (a: Uint32Array) => a.findIndex((v) => v >= minInk);
  const last = (a: Uint32Array) => {
    for (let i = a.length - 1; i >= 0; i--) if (a[i] >= minInk) return i;
    return -1;
  };
  const top = first(rowInk);
  const bottom = last(rowInk);
  const left = first(colInk);
  const right = last(colInk);
  if (top < 0 || left < 0 || bottom - top + 1 < minSize || right - left + 1 < minSize) return null;
  return { x0: x0 + left, y0: y0 + top, x1: x0 + right + 1, y1: y0 + bottom + 1 };
}

export type Block = { y0: number; y1: number };

/**
 * Splits the ink inside `rect` into horizontal blocks separated by at least `minGap` blank pixel rows.
 * A picture with a heading above it gives two blocks; a picture alone gives one.
 */
export function inkBlocks(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  rect: PxRect,
  minGap: number,
  opts: { threshold?: number; minInk?: number } = {},
): Block[] {
  const threshold = opts.threshold ?? 215;
  const minInk = opts.minInk ?? 2;
  const x0 = Math.max(0, Math.floor(rect.x0));
  const x1 = Math.min(width, Math.ceil(rect.x1));
  const y0 = Math.max(0, Math.floor(rect.y0));
  const y1 = Math.min(height, Math.ceil(rect.y1));
  const inked: boolean[] = [];
  for (let y = y0; y < y1; y++) {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i + 3] !== 0 && 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < threshold) n++;
    }
    inked.push(n >= minInk);
  }
  const blocks: Block[] = [];
  let start = -1;
  let blank = 0;
  for (let i = 0; i < inked.length; i++) {
    if (inked[i]) {
      if (start < 0) start = i;
      blank = 0;
    } else if (start >= 0 && ++blank >= minGap) {
      blocks.push({ y0: y0 + start, y1: y0 + i - blank + 1 });
      start = -1;
      blank = 0;
    }
  }
  if (start >= 0) blocks.push({ y0: y0 + start, y1: y0 + inked.length - blank });
  return blocks;
}

const coverage = (b: Block, rows: Block[]) => {
  let covered = 0;
  for (const r of rows) covered += Math.max(0, Math.min(b.y1, r.y1) - Math.max(b.y0, r.y0));
  return covered / Math.max(1, b.y1 - b.y0);
};

/**
 * Index of the first block that belongs to the picture. Leading blocks are dropped when they are (almost) entirely
 * text-layer text, short, and separated from what follows by a clear gap: a heading or a stray sentence, not a label.
 * Safeguards: at most two blocks are dropped, and nothing is dropped if less than half of the ink would remain
 * (a diagram made of many text boxes must not be eaten from the top).
 */
export function firstPictureBlock(blocks: Block[], textRows: Block[], opts: { minGap: number; maxBlockHeight: number; maxDrops?: number }): number {
  const maxDrops = opts.maxDrops ?? 2;
  let i = 0;
  while (i < blocks.length - 1 && i < maxDrops) {
    const b = blocks[i];
    const gap = blocks[i + 1].y0 - b.y1;
    if (gap >= opts.minGap && b.y1 - b.y0 <= opts.maxBlockHeight && coverage(b, textRows) >= 0.7) i++;
    else break;
  }
  if (i === 0) return 0;
  const total = blocks[blocks.length - 1].y1 - blocks[0].y0;
  const kept = blocks[blocks.length - 1].y1 - blocks[i].y0;
  return kept >= 0.5 * total ? i : 0;
}
