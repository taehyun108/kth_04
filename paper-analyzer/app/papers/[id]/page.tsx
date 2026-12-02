import { notFound } from "next/navigation";
import AnalysisPanel from "@/components/AnalysisPanel";
import FloatingChat from "@/components/FloatingChat";
import FuturePanel from "@/components/FuturePanel";
import PaperControls from "@/components/PaperControls";
import ReaderPane from "@/components/ReaderPane";
import { latestAnalysis } from "@/lib/ai/analyze";
import { describedFigures } from "@/lib/figures/describe";
import { getNote, listCategories } from "@/lib/records";
import { aiConfig } from "@/lib/settings";
import { listFigures } from "@/lib/storage/figures";
import { getPaper, readPageSummaries } from "@/lib/storage/papers";
import { latestFutureReport } from "@/lib/trends/store";
import styles from "../workspace.module.css";

export const dynamic = "force-dynamic";

export default async function PaperPage({ params }: PageProps<"/papers/[id]">) {
  const { id } = await params;
  const paper = getPaper(id);
  if (!paper) notFound();
  // The two file reads run together; the rest are quick database lookups.
  const [pages, descriptions] = await Promise.all([readPageSummaries(id), describedFigures(id)]);
  const figures = listFigures(id);
  const analysis = latestAnalysis(id);
  const cfg = aiConfig();
  const note = getNote(id);
  const future = latestFutureReport(id);
  const categories = listCategories();
  const categoryPath = categories.find((c) => c.id === paper.categoryId)?.path ?? null;

  return (
    <div className={styles.workspace}>
      <section className={styles.reader} aria-label="논문 본문">
        <header className={styles.header}>
          <p className={styles.crumb} data-testid="paper-category">
            {categoryPath ?? "미분류"}
          </p>
          <h1 className={styles.title} data-testid="paper-title">
            {paper.title ?? paper.fileName}
          </h1>
          <p className={styles.meta} data-testid="paper-meta">
            {paper.fileName} · {paper.pageCount}쪽 · {paper.ocrPages > 0 ? `OCR ${paper.ocrPages}쪽` : "글자 계층"}
            {paper.sensitive ? " · 미발표·민감 자료" : ""}
          </p>
        </header>
        {pages ? (
          <ReaderPane paperId={id} pageCount={paper.pageCount} pages={pages} figures={figures} descriptions={descriptions} visionOn={cfg.visionModel !== ""} sensitive={paper.sensitive} />
        ) : (
          <p style={{ padding: 20 }}>읽은 본문을 찾지 못했습니다.</p>
        )}
      </section>

      <aside className={styles.summary} aria-label="요약">
        <PaperControls
          key={`${paper.updatedAt}`}
          paperId={id}
          categories={categories}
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
      </aside>

      <FloatingChat
        paperId={id}
        sensitive={paper.sensitive}
        hasText={!!pages?.some((p) => p.charCount > 0)}
        aiConfigured={cfg.configured}
        aiProblem={cfg.problem}
        local={cfg.provider === "local"}
      />
    </div>
  );
}
