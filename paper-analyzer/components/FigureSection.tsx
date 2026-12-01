"use client";

import { useCallback, useRef, useState } from "react";
import { cropCandidates, figuresToForm } from "@/lib/figures/browser/crop";
import { detectFigures } from "@/lib/figures/detect";
import type { Extraction } from "@/lib/pdf/schema";
import type { FigureRecord } from "@/lib/storage/figures";
import FigureEditor from "./FigureEditor";
import styles from "./FigureSection.module.css";

type Props = { paperId: string; pageCount: number; initialFigures: FigureRecord[] };

export default function FigureSection({ paperId, pageCount, initialFigures }: Props) {
  const [figures, setFigures] = useState(initialFigures);
  const [version, setVersion] = useState(0); // busts the image cache after an edit
  const [editing, setEditing] = useState<FigureRecord | "new" | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const pdf = useRef<Promise<ArrayBuffer> | null>(null);

  // The PDF is fetched once and reused by the editor and by "find again".
  const getPdf = useCallback(() => {
    pdf.current ??= fetch(`/api/papers/${paperId}/pdf`).then((r) => {
      if (!r.ok) throw new Error("원본 PDF를 불러오지 못했습니다.");
      return r.arrayBuffer();
    });
    return pdf.current;
  }, [paperId]);

  async function reload() {
    const res = await fetch(`/api/papers/${paperId}/figures`, { cache: "no-store" });
    setFigures((await res.json()).figures);
    setVersion((v) => v + 1);
  }

  async function redetect() {
    setBusy("그림·표를 다시 찾는 중");
    setError("");
    try {
      const pagesRes = await fetch(`/api/papers/${paperId}/pages`, { cache: "no-store" });
      if (!pagesRes.ok) throw new Error("읽기 결과를 불러오지 못했습니다.");
      const extraction = (await pagesRes.json()) as Extraction;
      const report = await cropCandidates(await getPdf(), detectFigures(extraction.pages), {
        onProgress: (d, t) => setBusy(`그림·표를 자르는 중 (${d}/${t})`),
      });
      const res = await fetch(`/api/papers/${paperId}/figures`, { method: "PUT", body: figuresToForm(report.figures) });
      if (!res.ok) throw new Error((await res.json()).error ?? "저장하지 못했습니다.");
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function remove(f: FigureRecord) {
    if (!confirm(`${f.label}을(를) 목록에서 지울까요?`)) return;
    const res = await fetch(`/api/papers/${paperId}/figures/${f.id}`, { method: "DELETE" });
    if (!res.ok) setError("지우지 못했습니다.");
    else await reload();
  }

  const label = (k: FigureRecord["kind"]) => (k === "figure" ? "그림" : "표");

  return (
    <section aria-labelledby="fig-h" data-testid="figure-section">
      <div className={styles.head}>
        <h2 id="fig-h">
          그림·표 <small data-testid="figure-count">({figures.length}개)</small>
        </h2>
        <div className={styles.buttons}>
          <button type="button" onClick={() => setEditing("new")} disabled={!!busy} data-testid="add-figure">
            직접 추가
          </button>
          <button type="button" onClick={redetect} disabled={!!busy} data-testid="redetect">
            자동으로 다시 찾기
          </button>
        </div>
      </div>
      <p className={styles.note}>
        자동으로 찾은 영역은 틀릴 수 있습니다. 잘못된 것은 <strong>영역 수정</strong>으로 고치거나 지우세요. 직접 고친 것은 다시 찾아도 유지됩니다.
      </p>
      {busy && (
        <p role="status" data-testid="figure-busy">
          {busy}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert" data-testid="figure-error">
          {error}
        </p>
      )}

      {figures.length === 0 && !busy && <p data-testid="no-figures">찾은 그림·표가 없습니다. 직접 추가할 수 있습니다.</p>}
      <ul className={styles.grid}>
        {figures.map((f) => (
          <li key={f.id} className={styles.card} data-testid={`figure-${f.id}`} data-source={f.source} data-page={f.page}>
            {/* eslint-disable-next-line @next/next/no-img-element -- crops are local files, not optimisable assets */}
            <img src={`/api/papers/${paperId}/figures/${f.id}/image?v=${version}`} alt={`${f.label} (${f.page}쪽)`} loading="lazy" />
            <div className={styles.meta}>
              <strong>{f.label}</strong>
              <span className={styles.tag}>
                {label(f.kind)} · {f.page}쪽
              </span>
              {f.source === "manual" && <span className={styles.manual}>수정함</span>}
            </div>
            {f.caption && <p className={styles.caption}>{f.caption}</p>}
            <div className={styles.buttons}>
              <button type="button" onClick={() => setEditing(f)} data-testid={`edit-${f.id}`}>
                영역 수정
              </button>
              <button type="button" className={styles.danger} onClick={() => remove(f)} data-testid={`delete-${f.id}`}>
                지우기
              </button>
            </div>
          </li>
        ))}
      </ul>

      {editing && (
        <FigureEditor
          paperId={paperId}
          pageCount={pageCount}
          figure={editing === "new" ? null : editing}
          getPdf={getPdf}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await reload();
          }}
        />
      )}
    </section>
  );
}
