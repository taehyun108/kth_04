import { SECTION_LABEL, type SectionKey } from "@/lib/ai/schema";
import { sectionFigures, sectionList, VERIFY_LABEL, type ExportFigure, type ExportInput } from "./shared";

const dataUri = (f: ExportFigure) => (f.png ? `data:image/png;base64,${f.png.toString("base64")}` : null);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const quote = (s: string) => oneLine(s).replace(/([*_`[\]])/g, "\\$1");

function figureMd(f: ExportFigure): string {
  const uri = dataUri(f);
  const head = `**${f.label}** (${f.page}쪽)${f.source === "manual" ? " · 직접 수정함" : ""}`;
  return [head, uri ? `![${f.label}](${uri})` : "(이미지를 찾지 못했습니다)", f.caption ? `> ${oneLine(f.caption)}` : ""].filter(Boolean).join("\n\n");
}

/** One self-contained Markdown file: the cropped figures are embedded as data URIs. */
export function toMarkdown(input: ExportInput): string {
  const { paper, analysis, figures } = input;
  const out: string[] = [`# ${paper.title ?? paper.fileName}`, ""];
  out.push(`- 파일: ${paper.fileName} (${paper.pageCount}쪽${paper.ocrPages ? `, OCR ${paper.ocrPages}쪽` : ""})`);
  if (paper.year) out.push(`- 연도: ${paper.year}`);
  if (paper.keywords.length) out.push(`- 키워드: ${paper.keywords.join(", ")}`);
  if (analysis) {
    out.push(`- 분석: ${analysis.report.model} (${analysis.report.provider}), 인용문 ${Math.round(analysis.report.verifiedRatio * 100)}%가 본문에서 확인됨${input.createdAt ? `, ${input.createdAt.slice(0, 10)}` : ""}`);
  }
  out.push("");
  if (!analysis) {
    out.push("_아직 AI 분석을 하지 않았습니다._", "");
  } else {
    if (analysis.report.ocrEvidence > 0) out.push(`> OCR로 읽은 쪽을 근거로 든 인용이 ${analysis.report.ocrEvidence}개 있어 오탈자가 있을 수 있습니다.`, "");
    for (const { key, label, section } of sectionList(analysis)) {
      out.push(`## ${label}`, "", `_${VERIFY_LABEL[section.verification]}_`, "", section.text_ko, "");
      if (section.evidence.length) {
        out.push("근거:");
        for (const e of section.evidence) out.push(`- ${e.page}쪽${e.ocr ? " (OCR)" : ""} ${e.verified ? "✓" : "✗ 본문에서 확인 안 됨"}: "${quote(e.quote)}"`);
        out.push("");
      }
      for (const f of sectionFigures(section, figures)) out.push(figureMd(f), "");
      if (key === "future" && input.future) out.push(...futureMd(input.future));
    }
  }
  const unlinked = figures.filter((f) => !analysis || !sectionList(analysis).some((s) => sectionFigures(s.section, figures).some((g) => g.id === f.id)));
  if (unlinked.length) {
    out.push("## 그림·표", "");
    for (const f of unlinked) out.push(figureMd(f), "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function futureMd(r: NonNullable<ExportInput["future"]>): string[] {
  const out: string[] = ["### 향후 연구 분석", ""];
  out.push("#### 1. 논문이 밝힌 한계와 향후 연구", "", r.stated.text_ko, "");
  out.push("#### 2. 최근 연구 동향 (OpenAlex)", "");
  if (r.trends) {
    out.push(`기간 ${r.trends.fromYear}~${r.trends.toYear}. 최근 연도는 색인이 늦어 적게 나올 수 있습니다.`, "");
    for (const k of r.trends.keywords) {
      out.push(`- **${k.keyword}**: ${k.perYear.map((y) => `${y.year}년 ${y.count.toLocaleString()}편`).join(", ")} (합계 ${k.total.toLocaleString()}편)`);
      for (const w of k.topWorks) out.push(`  - [${w.title}](${w.url}) (${w.year ?? "연도 미상"}, 인용 ${w.citedBy.toLocaleString()}회)`);
    }
    out.push("");
  } else out.push(`_동향을 가져오지 못했습니다: ${r.trendsError ?? "알 수 없음"}_`, "");
  out.push("#### 3. AI가 제안한 연구 방향 (AI 제안)", "");
  for (const s of r.suggestions) out.push(`- **${s.title}**: ${s.rationale}`);
  out.push("", "#### 4. 내 연구 흐름과의 연결", "");
  if (r.history.related.length) {
    out.push("참고한 과거 논문:");
    for (const p of r.history.related) out.push(`- ${p.title}${p.category ? ` [${p.category}]` : ""}${p.relevant ? " ★" : ""} (공통 키워드: ${p.sharedKeywords.join(", ") || "-"})`);
    out.push("");
  }
  if (r.history.themes.length) out.push(`반복되는 주제: ${r.history.themes.join(", ")}`, "");
  out.push(r.history.suggestion, "");
  return out;
}

export { SECTION_LABEL };
export type { SectionKey };
