import Link from "next/link";
import { notFound } from "next/navigation";
import AnalysisPanel from "@/components/AnalysisPanel";
import FigureSection from "@/components/FigureSection";
import { describedFigures } from "@/lib/figures/describe";
import FuturePanel from "@/components/FuturePanel";
import PaperControls from "@/components/PaperControls";
import { latestAnalysis } from "@/lib/ai/analyze";
import { getNote, listCategories } from "@/lib/records";
import { aiConfig } from "@/lib/settings";
import { latestFutureReport } from "@/lib/trends/store";
import { listFigures } from "@/lib/storage/figures";
import { getPaper, readPages } from "@/lib/storage/papers";

export const dynamic = "force-dynamic";

export default async function PaperPage({ params }: PageProps<"/papers/[id]">) {
  const { id } = await params;
  const paper = getPaper(id);
  if (!paper) notFound();
  const pages = await readPages(id);
  const figures = listFigures(id);
  const analysis = latestAnalysis(id);
  const cfg = aiConfig();
  const note = getNote(id);
  const future = latestFutureReport(id);
  const descriptions = await describedFigures(id);

  return (
    <main>
      <p>
        <Link href="/">← 새 논문 올리기</Link>
      </p>
      <h1 data-testid="paper-title">{paper.title ?? paper.fileName}</h1>
      <p data-testid="paper-meta">
        {paper.fileName} · {paper.pageCount}쪽 · {paper.ocrPages > 0 ? `OCR ${paper.ocrPages}쪽` : "글자 계층"}
        {paper.sensitive ? " · 미발표·민감 자료" : ""}
      </p>

      <PaperControls
        key={`${paper.updatedAt}`}
        paperId={id}
        categories={listCategories()}
        categoryId={paper.categoryId}
        relevant={note.relevant}
        memo={note.memo}
        sensitive={paper.sensitive}
        proposal={analysis?.analysis.meta.category.proposal ?? null}
      />

      <AnalysisPanel
        paperId={id}
        sensitive={paper.sensitive}
        initial={analysis ? { id: analysis.id, createdAt: analysis.createdAt, analysis: analysis.analysis } : null}
        figures={figures}
        ai={{ provider: cfg.provider, model: cfg.model, configured: cfg.configured, problem: cfg.problem, local: cfg.provider === "local" }}
      />

      <FuturePanel
        key={`${future?.id ?? 0}-${analysis?.id ?? 0}`}
        paperId={id}
        hasAnalysis={!!analysis}
        sensitive={paper.sensitive}
        keywords={paper.keywords}
        initial={future ? { createdAt: future.createdAt, report: future.report } : null}
        aiConfigured={cfg.configured}
      />

      <FigureSection paperId={id} pageCount={paper.pageCount} initialFigures={figures} initialDescriptions={descriptions} visionOn={cfg.visionModel !== ""} sensitive={paper.sensitive} />

      <section aria-labelledby="text-h">
        <h2 id="text-h">읽은 본문</h2>
        {pages?.pages.map((p) => (
          <details key={p.page} data-testid={`page-text-${p.page}`}>
            <summary>
              {p.page}쪽 · {p.source === "ocr" ? `OCR (신뢰도 ${p.ocrConfidence ?? "?"}%)` : "글자 계층"} · {p.charCount.toLocaleString()}자
            </summary>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{p.text || "(글자가 없습니다)"}</pre>
          </details>
        ))}
      </section>
    </main>
  );
}
