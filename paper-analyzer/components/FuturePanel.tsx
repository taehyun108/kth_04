"use client";

import { useState } from "react";
import type { FutureReport } from "@/lib/trends/future";
import PageLink from "./PageLink";
import styles from "./FuturePanel.module.css";
import ui from "./ui.module.css";

type Props = {
  paperId: string;
  hasAnalysis: boolean;
  sensitive: boolean;
  keywords: string[];
  initial: { createdAt: string; report: FutureReport } | null;
  aiConfigured: boolean;
};

function YearBars({ perYear }: { perYear: { year: number; count: number }[] }) {
  const max = Math.max(1, ...perYear.map((y) => y.count));
  return (
    <div className={styles.bars} role="img" aria-label={perYear.map((y) => `${y.year}년 ${y.count}편`).join(", ")}>
      {perYear.map((y) => (
        <div key={y.year} className={styles.barRow}>
          <span className={styles.year}>{y.year}</span>
          <span className={styles.bar} style={{ width: `${(y.count / max) * 100}%` }} />
          <span className={styles.count}>{y.count.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

export default function FuturePanel({ paperId, hasAnalysis, sensitive, keywords, initial, aiConfigured }: Props) {
  const [row, setRow] = useState(initial);
  const [kw, setKw] = useState(keywords.join(", "));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(refresh = false) {
    setBusy(true);
    setError("");
    try {
      const list = kw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      const res = await fetch(`/api/papers/${paperId}/future`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords: list.length ? list : undefined, refresh }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "만들지 못했습니다.");
      setRow({ createdAt: body.report.generatedAt, report: body.report });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const r = row?.report;
  // Part 4 grouped by category.
  const groups = new Map<string, NonNullable<typeof r>["history"]["related"]>();
  for (const p of r?.history.related ?? []) groups.set(p.category ?? "미분류", [...(groups.get(p.category ?? "미분류") ?? []), p]);

  return (
    <section aria-labelledby="future-h" data-testid="future-panel">
      <div className={ui.row} style={{ justifyContent: "space-between" }}>
        <h2 id="future-h" style={{ margin: 0 }}>
          향후 연구 분석
        </h2>
        <button type="button" className={ui.btn} onClick={() => run(false)} disabled={busy || !hasAnalysis || !aiConfigured} data-testid="make-future">
          {busy ? "만드는 중..." : r ? "다시 만들기" : "향후 연구 분석 만들기"}
        </button>
      </div>
      {!hasAnalysis && <p className={ui.muted}>먼저 위에서 AI 요약을 만들어 주세요.</p>}

      <label className={ui.field} style={{ marginTop: 8 }}>
        <span>동향 조회 키워드 (영어, 쉼표로 구분, 최대 5개)</span>
        <input className={ui.input} value={kw} onChange={(e) => setKw(e.target.value)} data-testid="future-keywords" />
      </label>
      <p className={ui.muted} style={{ fontSize: "0.85rem" }}>
        키워드만 OpenAlex(학술 DB)로 전송됩니다. 논문 내용은 보내지 않습니다.
        {sensitive && " 이 논문은 민감 자료라 직접 입력한 키워드로만 조회합니다."}
      </p>
      {error && (
        <p className={ui.error} role="alert" data-testid="future-error">
          {error}
        </p>
      )}

      {r && (
        <div data-testid="future-report">
          <article className={ui.card} data-testid="future-part-1">
            <h3>
              1. 논문이 밝힌 한계와 향후 연구 <span className={`${styles.label} ${styles.fromPaper}`}>논문 원문</span>
            </h3>
            <p>{r.stated.text_ko}</p>
            {r.stated.evidence.length > 0 && (
              <ul className={ui.muted}>
                {r.stated.evidence.map((e, i) => (
                  <li key={i}>
                    <PageLink page={e.page} quote={e.quote} /> {e.verified ? "✓" : "✗ 확인 안 됨"} “{e.quote}”
                  </li>
                ))}
              </ul>
            )}
          </article>

          <article className={ui.card} data-testid="future-part-2">
            <h3>
              2. 최근 연구 동향 <span className={`${styles.label} ${styles.fromData}`}>OpenAlex 수치</span>
            </h3>
            {r.trends ? (
              <>
                <p className={ui.muted}>
                  {r.trends.fromYear}~{r.trends.toYear}년 · 최근 연도는 색인이 늦어 실제보다 적게 나올 수 있습니다.{r.trends.fromCache ? " (저장된 결과를 사용했습니다)" : ""}{" "}
                  <button type="button" className={`${ui.btn} ${ui.ghost}`} onClick={() => run(true)} disabled={busy}>
                    다시 조회
                  </button>
                </p>
                {r.trends.keywords.map((k) => (
                  <div key={k.keyword} data-testid={`trend-${k.keyword}`}>
                    <h4>
                      {k.keyword} <small className={ui.muted}>합계 {k.total.toLocaleString()}편</small>
                    </h4>
                    <YearBars perYear={k.perYear} />
                    <ul>
                      {k.topWorks.map((w) => (
                        <li key={w.url || w.title}>
                          <a href={w.url} target="_blank" rel="noreferrer">
                            {w.title}
                          </a>{" "}
                          <span className={ui.muted}>
                            ({w.year ?? "연도 미상"}, 인용 {w.citedBy.toLocaleString()}회{w.venue ? `, ${w.venue}` : ""})
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </>
            ) : (
              <p className={ui.note} data-testid="trends-error">
                동향을 가져오지 못했습니다: {r.trendsError ?? "알 수 없음"}
              </p>
            )}
          </article>

          <article className={ui.card} data-testid="future-part-3">
            <h3>
              3. 제안하는 연구 방향 <span className={`${styles.label} ${styles.fromAi}`}>AI 제안</span>
            </h3>
            <p className={ui.muted}>위 1·2번과 아래 4번을 근거로 AI가 만든 제안입니다. 사실이 아니라 아이디어입니다.</p>
            <ul>
              {r.suggestions.map((s, i) => (
                <li key={i}>
                  <strong>{s.title}</strong> — {s.rationale}{" "}
                  {s.basis.map((b) => (
                    <span key={b} className={ui.chip}>
                      {{ stated: "논문 한계", trend: "동향", history: "내 기록" }[b]}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
          </article>

          <article className={ui.card} data-testid="future-part-4">
            <h3>
              4. 내 연구 흐름과의 연결 <span className={`${styles.label} ${styles.fromAi}`}>AI 제안</span>
            </h3>
            {r.history.related.length === 0 ? (
              <p className={ui.muted}>비교할 과거 논문이 아직 없습니다. 비슷한 주제의 논문을 더 분석하면 여기에 연결됩니다.</p>
            ) : (
              [...groups.entries()].map(([cat, list]) => (
                <div key={cat} data-testid={`related-group-${cat}`}>
                  <h4>{cat}</h4>
                  <ul>
                    {list.map((p) => (
                      <li key={p.paperId}>
                        <a href={`/papers/${p.paperId}`}>
                          {p.relevant ? "★ " : ""}
                          {p.title}
                        </a>{" "}
                        <span className={ui.muted}>공통 키워드: {p.sharedKeywords.join(", ") || "-"}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
            {r.history.themes.length > 0 && (
              <p>
                <strong>반복되는 주제:</strong> {r.history.themes.join(", ")}
              </p>
            )}
            <p>{r.history.suggestion}</p>
          </article>

          <p className={ui.muted} style={{ fontSize: "0.85rem" }}>
            {r.model} · {row.createdAt.slice(0, 10)} · 참고한 과거 논문 {r.history.usedPapers}편 (요약과 키워드만 전송, 민감 자료 제외)
          </p>
        </div>
      )}
    </section>
  );
}
