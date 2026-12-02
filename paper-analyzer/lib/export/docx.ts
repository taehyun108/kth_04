import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from "docx";
import { pngSize, sectionFigures, sectionList, VERIFY_LABEL, type ExportFigure, type ExportInput } from "./shared";

const MAX_W = 560; // pixels at 96 dpi, about 14.8 cm

const p = (text: string, opts: { bold?: boolean; italics?: boolean; color?: string; size?: number } = {}) =>
  new Paragraph({ spacing: { after: 100 }, children: [new TextRun({ text, ...opts })] });

function figureParagraphs(f: ExportFigure): Paragraph[] {
  const out: Paragraph[] = [p(`${f.label} (${f.page}쪽)${f.source === "manual" ? " · 직접 수정함" : ""}`, { bold: true })];
  if (f.png) {
    const { width, height } = pngSize(f.png);
    const w = Math.min(MAX_W, width);
    out.push(new Paragraph({ spacing: { after: 80 }, children: [new ImageRun({ type: "png", data: f.png, transformation: { width: w, height: Math.round((height * w) / width) } })] }));
  } else out.push(p("(이미지를 찾지 못했습니다)", { italics: true }));
  if (f.caption) out.push(p(f.caption.replace(/\s+/g, " ").trim(), { italics: true, color: "555555", size: 20 }));
  return out;
}

export async function toDocx(input: ExportInput): Promise<Buffer> {
  const { paper, analysis, figures } = input;
  const body: Paragraph[] = [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(paper.title ?? paper.fileName)] })];
  body.push(p(`파일: ${paper.fileName} (${paper.pageCount}쪽${paper.ocrPages ? `, OCR ${paper.ocrPages}쪽` : ""})`));
  if (paper.year) body.push(p(`연도: ${paper.year}`));
  if (paper.keywords.length) body.push(p(`키워드: ${paper.keywords.join(", ")}`));

  if (!analysis) {
    body.push(p("아직 AI 분석을 하지 않았습니다.", { italics: true }));
  } else {
    body.push(p(`분석: ${analysis.report.model} (${analysis.report.provider}), 인용문 ${Math.round(analysis.report.verifiedRatio * 100)}%가 본문에서 확인됨`));
    if (analysis.report.ocrEvidence > 0) body.push(p(`OCR로 읽은 쪽을 근거로 든 인용이 ${analysis.report.ocrEvidence}개 있어 오탈자가 있을 수 있습니다.`, { italics: true, color: "996600" }));
    for (const { key, label, section } of sectionList(analysis)) {
      body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(label)] }));
      body.push(p(VERIFY_LABEL[section.verification], { italics: true, color: "666666", size: 20 }));
      for (const para of section.text_ko.split(/\n{2,}/)) body.push(p(para.trim()));
      for (const e of section.evidence) body.push(p(`근거 ${e.page}쪽${e.ocr ? " (OCR)" : ""} ${e.verified ? "✓" : "✗ 본문에서 확인 안 됨"}: "${e.quote.replace(/\s+/g, " ").trim()}"`, { size: 20, color: e.verified ? "333333" : "B00020" }));
      for (const f of sectionFigures(section, figures)) body.push(...figureParagraphs(f));
      if (key === "future" && input.future) {
        const r = input.future;
        body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun("향후 연구 분석")] }));
        body.push(p("1. 논문이 밝힌 한계와 향후 연구", { bold: true }), p(r.stated.text_ko));
        body.push(p("2. 최근 연구 동향 (OpenAlex)", { bold: true }));
        if (r.trends) for (const k of r.trends.keywords) body.push(p(`${k.keyword}: ${k.perYear.map((y) => `${y.year}년 ${y.count}편`).join(", ")}`), ...k.topWorks.map((w) => p(`  - ${w.title} (${w.year ?? "?"}, 인용 ${w.citedBy}회) ${w.url}`, { size: 20 })));
        else body.push(p(`동향을 가져오지 못했습니다: ${r.trendsError ?? "알 수 없음"}`, { italics: true }));
        body.push(p("3. AI가 제안한 연구 방향 (AI 제안)", { bold: true }), ...r.suggestions.map((s) => p(`${s.title}: ${s.rationale}`)));
        body.push(p("4. 내 연구 흐름과의 연결", { bold: true }), ...r.history.related.map((x) => p(`참고: ${x.title}${x.category ? ` [${x.category}]` : ""}`, { size: 20 })), p(r.history.suggestion));
      }
    }
  }
  const linked = new Set(analysis ? sectionList(analysis).flatMap((s) => sectionFigures(s.section, figures).map((f) => f.id)) : []);
  const rest = figures.filter((f) => !linked.has(f.id));
  if (rest.length) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun("그림·표")] }));
    for (const f of rest) body.push(...figureParagraphs(f));
  }
  return Packer.toBuffer(new Document({ sections: [{ children: body }] }));
}
