"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PROVIDER_LABEL, type AiProviderId } from "@/lib/ai/providers";
import type { StoredAnalysis } from "@/lib/ai/schema";
import { SECTION_KEYS, SECTION_LABEL, type Verification } from "@/lib/ai/sections";
import { resolveAll } from "@/lib/figures/resolve";
import PageLink from "./PageLink";
import { figureImageUrl } from "@/lib/figures/url";
import type { FigureRecord } from "@/lib/storage/figures";
import styles from "./AnalysisPanel.module.css";

type Props = {
  paperId: string;
  sensitive: boolean;
  initial: { id: number; createdAt: string; analysis: StoredAnalysis } | null;
  figures: FigureRecord[];
  ai: { provider: string; model: string; configured: boolean; problem: string | null; local: boolean };
};

const BADGE: Record<Verification, { text: string; cls: string }> = {
  verified: { text: "근거 확인됨", cls: styles.ok },
  partial: { text: "일부만 확인됨", cls: styles.warn },
  unverified: { text: "근거 확인 안 됨", cls: styles.bad },
  none: { text: "논문에 명시 없음", cls: styles.none },
};

export default function AnalysisPanel({ paperId, sensitive, initial, figures, ai }: Props) {
  const router = useRouter();
  const [row, setRow] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const blocked = sensitive && !ai.local;
  const canRun = !busy && !blocked && ai.configured;

  async function run() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/papers/${paperId}/analyze`, { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "분석하지 못했습니다.");
      setRow({ id: body.analysisId, createdAt: new Date().toISOString(), analysis: body.analysis });
      router.refresh(); // the future-research panel below depends on the saved analysis
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const a = row?.analysis;
  return (
    <section aria-labelledby="analysis-h" data-testid="analysis-panel">
      <div className={styles.head}>
        <h2 id="analysis-h">AI 요약</h2>
        <div className={styles.buttons}>
          <button type="button" onClick={run} disabled={!canRun} data-testid="analyze">
            {busy ? "AI가 읽는 중..." : a ? "다시 분석" : "분석 시작"}
          </button>
          {a && (
            <>
              <a className={styles.link} href={`/api/papers/${paperId}/export?format=md`} download data-testid="export-md">
                Markdown
              </a>
              <a className={styles.link} href={`/api/papers/${paperId}/export?format=docx`} download data-testid="export-docx">
                Word
              </a>
            </>
          )}
        </div>
      </div>

      {blocked && (
        <p className={styles.notice} data-testid="sensitive-notice">
          미발표·민감 자료로 표시된 논문이라 외부 AI로 보내지 않습니다. 내 컴퓨터의 로컬 모델을 설정하면 분석할 수 있습니다.
        </p>
      )}
      {!blocked && !ai.configured && (
        <p className={styles.notice} data-testid="ai-not-configured">
          {ai.problem} <Link href="/settings">설정에서 확인하기</Link>
        </p>
      )}
      {!a && !busy && ai.configured && !blocked && (
        <p className={styles.hint}>
          사용할 AI: {PROVIDER_LABEL[ai.provider as AiProviderId] ?? ai.provider} · {ai.model}
          {ai.provider !== "local" && ai.provider !== "mock" && ` · 논문 본문(이메일·저자 정보·참고문헌 제외)이 ${PROVIDER_LABEL[ai.provider as AiProviderId]} 서버로 전송됩니다. 이용 약관에 따라 입력이 모델 개선에 쓰일 수 있으니 서비스별 설정을 확인하세요.`}
        </p>
      )}
      {busy && (
        <p role="status" data-testid="analyze-busy">
          AI가 논문을 읽고 있습니다. 긴 논문은 몇 분 걸릴 수 있습니다.
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert" data-testid="analyze-error">
          {error}
        </p>
      )}

      {a && (
        <>
          <p className={styles.meta} data-testid="analysis-meta">
            {a.report.model} · 인용문 {Math.round(a.report.verifiedRatio * 100)}%가 본문에서 확인됨 · 호출 {a.report.calls}회 · {row.createdAt.slice(0, 10)}
            {a.report.sanitize.authorBlockRemoved || a.report.sanitize.emails > 0
              ? ` · 전송 전 정리: 이메일 ${a.report.sanitize.emails}개${a.report.sanitize.authorBlockRemoved ? ", 저자 정보" : ""}${a.report.sanitize.referencesCut ? ", 참고문헌" : ""} 제외`
              : ""}
          </p>
          {a.report.ocrEvidence > 0 && (
            <p className={styles.notice} data-testid="ocr-evidence-note">
              OCR로 읽은 쪽을 근거로 든 인용이 {a.report.ocrEvidence}개 있습니다. 글자 인식 오류가 섞였을 수 있습니다.
            </p>
          )}
          {a.report.truncatedPages.length > 0 && <p className={styles.notice}>분량 때문에 {a.report.truncatedPages.join(", ")}쪽은 분석에 포함하지 못했습니다.</p>}

          {SECTION_KEYS.map((key) => {
            const s = a.sections[key];
            const linked = resolveAll(s.figures, figures);
            const badge = BADGE[s.verification];
            return (
              <article key={key} className={styles.section} data-testid={`section-${key}`} data-verification={s.verification}>
                <h3>
                  {SECTION_LABEL[key]} <span className={`${styles.badge} ${badge.cls}`}>{badge.text}</span>
                </h3>
                {s.text_ko.split(/\n{2,}/).map((para, i) => (
                  <p key={i}>{para}</p>
                ))}
                {s.evidence.length > 0 && (
                  <details className={styles.evidence}>
                    <summary>근거 {s.evidence.length}개</summary>
                    <ul>
                      {s.evidence.map((e, i) => (
                        <li key={i} className={e.verified ? undefined : styles.unverifiedQuote}>
                          <PageLink page={e.page} quote={e.quote} />
                          {e.ocr && <span className={styles.tag}>OCR</span>} {e.verified ? "✓" : "✗ 본문에서 확인 안 됨"} “{e.quote}”
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {linked.length > 0 && (
                  <div className={styles.figures} data-testid={`figures-${key}`}>
                    {linked.map((f) => (
                      <figure key={f.id}>
                        <a href={figureImageUrl(paperId, f)} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element -- local crop */}
                          <img src={figureImageUrl(paperId, f)} alt={`${f.label} (${f.page}쪽)`} loading="lazy" />
                        </a>
                        <figcaption>
                          <strong>{f.label}</strong> · {f.page}쪽{f.caption ? ` · ${f.caption.slice(0, 120)}` : ""}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </>
      )}
    </section>
  );
}
