import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MockProvider, resetMockCalls } from "@/lib/ai/mock";
import { closeAllDbs, getDb } from "@/lib/db";
import { EgressBlockedError } from "@/lib/egress";
import { DescribeError, describeFigure, describedFigures } from "@/lib/figures/describe";
import type { Extraction } from "@/lib/pdf/schema";
import { setSetting } from "@/lib/settings";
import { upsertFigure } from "@/lib/storage/figures";
import { savePaper } from "@/lib/storage/papers";

const text = "A reasonably long line of text for the paper used in this test";
const extraction: Extraction = {
  fileName: "a.pdf", sensitive: false, pageCount: 1, totalMs: 1,
  pages: [{ page: 1, width: 612, height: 792, source: "text", text, charCount: text.length, script: "en", boxes: [], ms: 1 }],
};
const png = (n: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from([n, n, n])]);
const input = { id: "fig-01", kind: "figure" as const, number: 1, label: "Figure 1", page: 1, x: 10, y: 10, w: 100, h: 100, caption: "A chart", source: "auto" as const };

let dir: string;
let paperId: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-desc-"));
  process.env.PAPER_DATA_DIR = dir;
  process.env.AI_PROVIDER = "mock";
  resetMockCalls();
  paperId = (await savePaper(Buffer.from("%PDF-1.4\n%%EOF\n"), extraction)).id;
  await upsertFigure(paperId, input, png(1));
});
afterEach(async () => {
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  delete process.env.AI_PROVIDER;
  await rm(dir, { recursive: true, force: true });
});

describe("figure descriptions", () => {
  it("are off until a vision model is chosen, and nothing is sent", async () => {
    await expect(describeFigure(paperId, "fig-01", { provider: new MockProvider("m") })).rejects.toMatchObject({ code: "off" });
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM egress_log").get()).toEqual({ n: 0 });
  });

  it("send the picture and caption to the chosen vision model, and store the answer", async () => {
    setSetting("ai.vision_model", "vision-x");
    let seen: { model?: string; images?: string[]; content?: string } = {};
    const provider = new MockProvider("m");
    const real = provider.chat.bind(provider);
    provider.chat = async (req) => ((seen = { model: req.model, images: req.messages[1].images, content: req.messages[1].content }), real(req));
    const d = await describeFigure(paperId, "fig-01", { provider });
    expect(d.text).toContain("모의 그림 설명");
    expect(seen.model).toBe("vision-x");
    expect(seen.images?.[0]).toMatch(/^data:image\/png;base64,/);
    expect(seen.content).toContain("A chart");
    expect((await describedFigures(paperId))[0]).toMatchObject({ figureId: "fig-01", model: "vision-x", stale: false });
  });

  it("are marked stale when the picture is cropped again", async () => {
    setSetting("ai.vision_model", "vision-x");
    await describeFigure(paperId, "fig-01", { provider: new MockProvider("m") });
    await upsertFigure(paperId, input, png(2));
    expect((await describedFigures(paperId))[0].stale).toBe(true);
  });

  it("are refused for a sensitive paper before anything is read or sent", async () => {
    setSetting("ai.vision_model", "vision-x");
    getDb().prepare("UPDATE papers SET sensitive = 1 WHERE id = ?").run(paperId);
    await expect(describeFigure(paperId, "fig-01", { provider: new MockProvider("m") })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(DescribeError).toBeDefined();
  });

  it("report a missing figure", async () => {
    setSetting("ai.vision_model", "vision-x");
    await expect(describeFigure(paperId, "fig-09", { provider: new MockProvider("m") })).rejects.toMatchObject({ code: "not-found" });
  });
});
