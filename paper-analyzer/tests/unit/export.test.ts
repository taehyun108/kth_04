import JSZip from "jszip";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { toDocx } from "@/lib/export/docx";
import { toMarkdown } from "@/lib/export/markdown";
import type { ExportFigure, ExportInput } from "@/lib/export/shared";
import { resolveAll, resolveFigure } from "@/lib/figures/resolve";
import type { StoredAnalysis } from "@/lib/ai/schema";
import { closeAllDbs } from "@/lib/db";
import { aiConfig, setSetting } from "@/lib/settings";

// A real 2x1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEklEQVR4nGP4z8Dwn4EBBBgAFAAD/qxO9AAAAABJRU5ErkJggg==", "base64");

const fig = (id: string, kind: "figure" | "table", number: number, label: string, page = 1): ExportFigure => ({
  id, paperId: "p".repeat(24), kind, number, label, page, x: 0, y: 0, w: 10, h: 10, caption: `${label} caption`, source: id.startsWith("man") ? "manual" : "auto", png: PNG,
});
const figures = [fig("fig-01", "figure", 1, "Figure 1"), fig("tab-01", "table", 1, "Table 1", 2), fig("fig-zh-01", "figure", 1, "图 1", 9)];

describe("resolveFigure", () => {
  it("matches by kind and number across notations", () => {
    expect(resolveFigure("Fig. 1", figures)?.id).toBe("fig-01");
    expect(resolveFigure("Figure 1", figures)?.id).toBe("fig-01");
    expect(resolveFigure("TABLE I", figures)?.id).toBe("tab-01");
    expect(resolveFigure("Table 1", figures)?.id).toBe("tab-01");
  });
  it("prefers the figure written in the same script as the reference", () => {
    expect(resolveFigure("图 1", figures)?.id).toBe("fig-zh-01");
  });
  it("returns null for unknown or malformed references", () => {
    expect(resolveFigure("Figure 7", figures)).toBeNull();
    expect(resolveFigure("see above", figures)).toBeNull();
  });
  it("lists each figure once, in order of mention", () => {
    expect(resolveAll(["Table 1", "Fig. 1", "Figure 1", "Figure 9"], figures).map((f) => f.id)).toEqual(["tab-01", "fig-01"]);
  });
});

const section = (text: string, figs: string[], verified = true) => ({
  status: "found" as const, text_ko: text, figures: figs, verification: (verified ? "verified" : "unverified") as "verified" | "unverified",
  evidence: [{ page: 2, quote: "A *quoted* line", verified, corrected: false, ocr: !verified }],
});
const analysis: StoredAnalysis = {
  meta: { title: "Widgets", year: 2025, language: "en", keywords_en: ["widgets"], category: { choice: null, proposal: null } },
  sections: {
    abstract: section("초록 내용", []),
    intro: section("서론 내용", ["Figure 1"]),
    method: section("방법 내용", ["Table 1"]),
    measure: section("측정 내용", [], false),
    result: section("결과 내용", ["Fig. 1", "图 1"]),
    future: { status: "not_stated", text_ko: "논문에 명시 없음", figures: [], evidence: [], verification: "none" },
  },
  report: { provider: "mock", model: "m1", promptVersion: "analysis-1", calls: 1, verifiedRatio: 0.8, ocrEvidence: 1, truncatedPages: [], sanitize: { emails: 0, phones: 0, orcids: 0, authorBlockRemoved: false, referencesCut: false, charsBefore: 1, charsAfter: 1 }, notes: [] },
};
const input = (): ExportInput => ({
  paper: { id: "p".repeat(24), sha256: "x", fileName: "my paper.pdf", sizeBytes: 1, pageCount: 9, ocrPages: 1, sensitive: false, title: "Widgets", authors: null, year: 2025, doi: null, language: "en", categoryId: null, keywords: ["widgets"], savedAt: "2025-01-01", updatedAt: "2025-01-01" },
  analysis, createdAt: "2025-06-01T00:00:00Z", figures,
});

describe("toMarkdown", () => {
  const md = toMarkdown(input());
  it("has the six sections in order with their verification status", () => {
    const heads = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(heads.slice(0, 6)).toEqual(["초록", "서론", "실험방법", "측정방법", "결과", "향후 연구"]);
    expect(md).toContain("_근거 확인됨_");
    expect(md).toContain("_근거 확인 안 됨_");
    expect(md).toContain("_논문에 명시 없음_");
  });
  it("embeds the figures a section refers to, once per section, and escapes quoted text", () => {
    expect((md.match(/!\[Figure 1\]\(data:image\/png;base64,/g) ?? []).length).toBe(2); // intro and result
    expect(md).toContain("![Table 1](data:image/png;base64,");
    expect(md).toContain("![图 1](data:image/png;base64,");
    expect(md).toContain('"A \\*quoted\\* line"');
    expect(md).toContain("✗ 본문에서 확인 안 됨");
  });
  it("notes the OCR evidence and handles a paper that was never analysed", () => {
    expect(md).toContain("OCR로 읽은 쪽을 근거로 든 인용이 1개");
    const none = toMarkdown({ ...input(), analysis: null, createdAt: null });
    expect(none).toContain("아직 AI 분석을 하지 않았습니다");
    expect(none).toContain("## 그림·표"); // figures still exported
  });
});

describe("toDocx", () => {
  it("produces a Word file with the text and the images", async () => {
    const zip = await JSZip.loadAsync(await toDocx(input()));
    const xml = await zip.file("word/document.xml")!.async("string");
    for (const word of ["초록", "서론", "실험방법", "측정방법", "결과", "향후 연구", "근거 확인됨", "Figure 1"]) expect(xml).toContain(word);
    // Identical images are stored once in the file but placed wherever they are referenced.
    expect(Object.keys(zip.files).some((f) => f.startsWith("word/media/"))).toBe(true);
    expect((xml.match(/<w:drawing>/g) ?? []).length).toBe(4); // intro, method, and two in result
  });
});

describe("aiConfig", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "paper-lens-cfg-"));
    process.env.PAPER_DATA_DIR = dir;
    for (const k of ["AI_PROVIDER", "NVIDIA_API_KEY", "NVIDIA_MODEL", "AI_LOCAL_MODEL"]) delete process.env[k];
  });
  afterEach(async () => {
    closeAllDbs();
    for (const k of ["AI_PROVIDER", "NVIDIA_API_KEY", "NVIDIA_MODEL", "AI_LOCAL_MODEL", "PAPER_DATA_DIR"]) delete process.env[k];
    await rm(dir, { recursive: true, force: true });
  });

  it("explains what is missing for NVIDIA: first the key, then the model", () => {
    expect(aiConfig()).toMatchObject({ provider: "nvidia", configured: false, problem: expect.stringContaining("NVIDIA_API_KEY") });
    process.env.NVIDIA_API_KEY = "nvapi-x";
    expect(aiConfig().problem).toContain("모델");
    setSetting("ai.model", "vendor/model-1");
    expect(aiConfig()).toMatchObject({ configured: true, model: "vendor/model-1", problem: null });
  });
  it("lets the settings screen override the environment's model", () => {
    process.env.NVIDIA_API_KEY = "nvapi-x";
    process.env.NVIDIA_MODEL = "env/model";
    expect(aiConfig().model).toBe("env/model");
    setSetting("ai.model", "ui/model");
    expect(aiConfig().model).toBe("ui/model");
    setSetting("ai.model", "");
    expect(aiConfig().model).toBe("env/model");
  });
  it("does not need a key for a local model, and treats the mock as always configured", () => {
    process.env.AI_PROVIDER = "local";
    process.env.AI_LOCAL_MODEL = "llama3";
    expect(aiConfig()).toMatchObject({ provider: "local", configured: true, baseURL: "http://localhost:11434/v1" });
    process.env.AI_PROVIDER = "mock";
    expect(aiConfig()).toMatchObject({ provider: "mock", configured: true });
  });
});
