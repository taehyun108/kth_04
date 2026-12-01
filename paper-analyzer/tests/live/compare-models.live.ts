// Compares candidate models on the public test papers. It sends public papers (never the sensitive ones) to the
// NVIDIA API, so it needs NVIDIA_API_KEY and COMPARE_MODELS (comma-separated model ids) in .env.local.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzePaper } from "@/lib/ai/analyze";
import { OpenAiCompatProvider } from "@/lib/ai/openaiCompat";
import { SECTION_KEYS } from "@/lib/ai/schema";
import { closeAllDbs } from "@/lib/db";
import { savePaper } from "@/lib/storage/papers";
import { readPaper } from "../helpers/readPaper";

const root = path.join(__dirname, "..", "..");
function loadEnv() {
  const file = path.join(root, ".env.local");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

const key = process.env.NVIDIA_API_KEY ?? "";
const models = (process.env.COMPARE_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const base = process.env.NVIDIA_BASE_URL || "https://integrate.api.nvidia.com/v1";
const manifest = JSON.parse(readFileSync(path.join(root, "fixtures", "papers.manifest.json"), "utf8")) as { papers: { id: string; lang: string }[] };

describe.skipIf(!key || models.length === 0)("model comparison (live)", () => {
  it("analyses every test paper with every candidate model and writes a table", async () => {
    const rows: string[] = [];
    for (const model of models) {
      for (const paper of manifest.papers) {
        const file = path.join(root, "fixtures", "papers", `${paper.id}.pdf`);
        if (!existsSync(file)) continue;
        const dir = await mkdtemp(path.join(tmpdir(), "paper-lens-compare-"));
        process.env.PAPER_DATA_DIR = dir;
        const started = Date.now();
        let cells: string;
        try {
          const pages = await readPaper(file);
          const { id } = await savePaper(readFileSync(file), { fileName: `${paper.id}.pdf`, sensitive: false, pageCount: pages.length, totalMs: 0, pages });
          const { analysis } = await analyzePaper(id, { provider: new OpenAiCompatProvider("nvidia", model, false, base, key) });
          const notStated = SECTION_KEYS.filter((k) => analysis.sections[k].status === "not_stated").length;
          const badSections = SECTION_KEYS.filter((k) => analysis.sections[k].status === "found" && analysis.sections[k].verification !== "verified").length;
          cells = `${Math.round(analysis.report.verifiedRatio * 100)}% | ${notStated} | ${badSections} | ${analysis.report.calls}`;
        } catch (e) {
          cells = `실패: ${(e instanceof Error ? e.message : String(e)).replace(/\|/g, "/").slice(0, 80)} | - | - | -`;
        } finally {
          closeAllDbs();
          await rm(dir, { recursive: true, force: true });
        }
        rows.push(`| ${model} | ${paper.id} (${paper.lang}) | ${cells} | ${Math.round((Date.now() - started) / 1000)}초 |`);
      }
    }
    const table = ["| 모델 | 논문 | 인용 확인율 | 명시 없음 항목 | 근거 미확인 항목 | 호출 수 | 시간 |", "|---|---|---|---|---|---|---|", ...rows].join("\n");
    mkdirSync(path.join(root, "data"), { recursive: true });
    writeFileSync(path.join(root, "data", "compare-models.md"), `${table}\n\n한국어 자연스러움과 중국어 이해는 사람이 직접 읽어 평가해야 한다(자동 평가 불가).\n`);
    console.log(`\n${table}\n`);
    expect(rows.length).toBeGreaterThan(0);
  });
});
