import { describe, expect, it } from "vitest";
import { firstPictureBlock, inkBlocks, inkBounds } from "@/lib/figures/raster";

function image(w: number, h: number, draw: (set: (x: number, y: number, v?: number) => void) => void) {
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  draw((x, y, v = 0) => {
    const i = (y * w + x) * 4;
    px[i] = px[i + 1] = px[i + 2] = v;
  });
  return px;
}
const box = (set: (x: number, y: number) => void, x0: number, y0: number, x1: number, y1: number) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y);
};

describe("inkBounds", () => {
  it("finds the box around dark pixels", () => {
    const px = image(100, 80, (set) => box(set, 20, 10, 60, 50));
    expect(inkBounds(px, 100, 80, { x0: 0, y0: 0, x1: 100, y1: 80 })).toEqual({ x0: 20, y0: 10, x1: 60, y1: 50 });
  });
  it("only looks inside the given rectangle", () => {
    const px = image(100, 80, (set) => {
      box(set, 5, 5, 30, 30);
      box(set, 50, 40, 90, 70);
    });
    expect(inkBounds(px, 100, 80, { x0: 40, y0: 30, x1: 100, y1: 80 })).toEqual({ x0: 50, y0: 40, x1: 90, y1: 70 });
  });
  it("ignores isolated specks", () => {
    const px = image(100, 80, (set) => {
      box(set, 20, 20, 60, 50);
      set(90, 5); // a single speck
    });
    expect(inkBounds(px, 100, 80, { x0: 0, y0: 0, x1: 100, y1: 80 })).toEqual({ x0: 20, y0: 20, x1: 60, y1: 50 });
  });
  it("returns null for a blank area or a tiny mark", () => {
    expect(inkBounds(image(50, 50, () => {}), 50, 50, { x0: 0, y0: 0, x1: 50, y1: 50 })).toBeNull();
    const tiny = image(50, 50, (set) => box(set, 10, 10, 13, 13));
    expect(inkBounds(tiny, 50, 50, { x0: 0, y0: 0, x1: 50, y1: 50 })).toBeNull();
  });
  it("treats light grey as background", () => {
    const px = image(40, 40, (set) => box((x, y) => set(x, y, 240), 5, 5, 35, 35));
    expect(inkBounds(px, 40, 40, { x0: 0, y0: 0, x1: 40, y1: 40 })).toBeNull();
  });
});

describe("inkBlocks / firstPictureBlock", () => {
  const whole = { x0: 0, y0: 0, x1: 100, y1: 100 };
  // A short heading (rows 5-12), a clear gap, then a picture (rows 40-90).
  const img = () =>
    image(100, 100, (set) => {
      box(set, 10, 5, 80, 12);
      box(set, 10, 40, 90, 90);
    });

  it("splits ink into blocks at gaps of at least minGap rows", () => {
    expect(inkBlocks(img(), 100, 100, whole, 10)).toEqual([
      { y0: 5, y1: 12 },
      { y0: 40, y1: 90 },
    ]);
    expect(inkBlocks(img(), 100, 100, whole, 40)).toEqual([{ y0: 5, y1: 90 }]);
  });

  it("drops a leading block that is only text, keeps one that is part of the picture", () => {
    const blocks = inkBlocks(img(), 100, 100, whole, 10);
    expect(firstPictureBlock(blocks, [{ y0: 4, y1: 13 }], { minGap: 10, maxBlockHeight: 30 })).toBe(1);
    expect(firstPictureBlock(blocks, [], { minGap: 10, maxBlockHeight: 30 })).toBe(0); // not text-layer text
    expect(firstPictureBlock(blocks, [{ y0: 4, y1: 13 }], { minGap: 40, maxBlockHeight: 30 })).toBe(0); // gap too small
    expect(firstPictureBlock(blocks, [{ y0: 4, y1: 13 }], { minGap: 10, maxBlockHeight: 3 })).toBe(0); // too tall to be a heading
  });

  it("never drops the only block", () => {
    const blocks = inkBlocks(image(50, 50, (set) => box(set, 5, 5, 45, 20)), 50, 50, { x0: 0, y0: 0, x1: 50, y1: 50 }, 5);
    expect(firstPictureBlock(blocks, [{ y0: 0, y1: 50 }], { minGap: 5, maxBlockHeight: 100 })).toBe(0);
  });

  it("does not eat a diagram made of many text blocks", () => {
    // Five text-only blocks, then one real picture block: dropping the text would leave less than half the ink only if it is big.
    const blocks = [
      { y0: 0, y1: 10 },
      { y0: 20, y1: 30 },
      { y0: 40, y1: 50 },
      { y0: 60, y1: 70 },
      { y0: 80, y1: 90 },
    ];
    const rows = blocks.map((b) => ({ y0: b.y0, y1: b.y1 }));
    // Dropping two leaves 3 of 5 blocks (spans 40-90 of 0-90 = 55%) which is allowed; a third drop would not be.
    expect(firstPictureBlock(blocks, rows, { minGap: 5, maxBlockHeight: 30 })).toBe(2);
    expect(firstPictureBlock(blocks, rows, { minGap: 5, maxBlockHeight: 30, maxDrops: 4 })).toBe(0); // 4 drops would keep only 10%
  });
});
