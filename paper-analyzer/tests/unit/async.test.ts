import { describe, expect, it } from "vitest";
import { allSettledOrThrow, mapLimit } from "@/lib/async";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mapLimit", () => {
  it("keeps input order and never runs more than the limit at once", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([30, 5, 20, 1, 10], 2, async (ms, i) => {
      peak = Math.max(peak, ++running);
      await tick(ms);
      running--;
      return i * 10;
    });
    expect(out).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
  });

  it("starts nothing new after a failure, waits for the calls in flight, then throws the first error", async () => {
    const started: number[] = [];
    let finished = 0;
    const run = mapLimit([0, 1, 2, 3, 4], 2, async (i) => {
      started.push(i);
      if (i === 0) throw new Error("first");
      await tick(20);
      finished++;
      return i;
    });
    await expect(run).rejects.toThrow("first");
    expect(started).toEqual([0, 1]);
    expect(finished).toBe(1); // item 1 was allowed to finish before the error was reported
  });

  it("handles an empty list", async () => {
    expect(await mapLimit([], 3, async () => 1)).toEqual([]);
  });
});

describe("allSettledOrThrow", () => {
  it("returns every value, or the first error once all have settled", async () => {
    expect(await allSettledOrThrow([Promise.resolve(1), Promise.resolve("a")] as const)).toEqual([1, "a"]);
    let slowDone = false;
    const slow = tick(20).then(() => (slowDone = true));
    await expect(allSettledOrThrow([Promise.reject(new Error("x")), slow])).rejects.toThrow("x");
    expect(slowDone).toBe(true);
  });
});
