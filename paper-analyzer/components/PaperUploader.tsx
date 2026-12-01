"use client";

import { useRef, useState } from "react";
import { detectFigures } from "@/lib/figures/detect";
import { cropCandidates, figuresToForm } from "@/lib/figures/browser/crop";
import { extractPdf, type OcrLangChoice, type OcrMode, type Progress } from "@/lib/pdf/browser/extract";
import type { Extraction, ScriptKind } from "@/lib/pdf/schema";
import { summarizeScripts } from "@/lib/pdf/text";
import styles from "./PaperUploader.module.css";

type Status = "idle" | "running" | "saving" | "figures" | "done" | "error";
type FigureSummary = { figures: number; tables: number; skipped: number };
type Saved = { id: string; duplicate: boolean };

const SCRIPT_LABEL: Record<ScriptKind, string> = { ko: "한국어", zh: "중국어", en: "영어", other: "기타", none: "-" };
const MAX_PDF_MB = 80;

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

export default function PaperUploader() {
  const [file, setFile] = useState<File | null>(null);
  const [sensitive, setSensitive] = useState(false);
  const [ocr, setOcr] = useState<OcrMode>("auto");
  const [ocrLang, setOcrLang] = useState<OcrLangChoice>("auto");
  const [status, setStatus] = useState<Status>("idle");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Extraction | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [figSummary, setFigSummary] = useState<FigureSummary | null>(null);
  const [figMessage, setFigMessage] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(1);
  const abortRef = useRef<AbortController | null>(null);

  const busy = status === "running" || status === "saving" || status === "figures";

  function pick(f: File | null) {
    setError("");
    if (f && !/\.pdf$/i.test(f.name) && f.type !== "application/pdf") {
      setError("PDF 파일만 올릴 수 있습니다.");
      return;
    }
    if (f && f.size > MAX_PDF_MB * 1024 * 1024) {
      setError(`파일이 ${MAX_PDF_MB}MB보다 큽니다.`);
      return;
    }
    setFile(f);
    setResult(null);
    setSaved(null);
    setFigSummary(null);
    setStatus("idle");
  }

  async function start() {
    if (!file) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("running");
    setError("");
    setResult(null);
    setSaved(null);
    setFigSummary(null);
    setProgress(null);
    try {
      const bytes = await file.arrayBuffer();
      const extraction = await extractPdf(bytes, file.name, sensitive, {
        ocr,
        ocrLang,
        signal: controller.signal,
        onProgress: setProgress,
      });
      setResult(extraction);
      setSelected(1);

      setStatus("saving");
      const form = new FormData();
      form.set("pdf", new Blob([bytes], { type: "application/pdf" }), file.name);
      form.set("extraction", JSON.stringify(extraction));
      const res = await fetch("/api/papers", { method: "POST", body: form });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "저장하지 못했습니다.");
      setSaved({ id: body.id, duplicate: body.duplicate });

      // Find figures and tables, crop them from the page images, and store them with the paper.
      setStatus("figures");
      setFigMessage("그림·표를 찾는 중");
      const candidates = detectFigures(extraction.pages);
      const report = await cropCandidates(bytes, candidates, {
        signal: controller.signal,
        onProgress: (done, total) => setFigMessage(`그림·표를 자르는 중 (${done}/${total})`),
      });
      const figRes = await fetch(`/api/papers/${body.id}/figures`, { method: "PUT", body: figuresToForm(report.figures) });
      if (!figRes.ok) throw new Error((await figRes.json()).error ?? "그림·표를 저장하지 못했습니다.");
      setFigSummary({
        figures: report.figures.filter((f) => f.kind === "figure").length,
        tables: report.figures.filter((f) => f.kind === "table").length,
        skipped: report.skipped.length,
      });
      setStatus("done");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStatus("idle");
        setError("취소했습니다.");
      } else {
        setStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      abortRef.current = null;
    }
  }

  const scripts = result ? summarizeScripts(result.pages) : null;
  const ocrPages = result?.pages.filter((p) => p.source === "ocr") ?? [];
  const avgConfidence = ocrPages.length
    ? Math.round(ocrPages.reduce((s, p) => s + (p.ocrConfidence ?? 0), 0) / ocrPages.length)
    : null;
  const current = result?.pages[selected - 1];
  const pct = progress && progress.pageCount ? Math.round(((progress.phase === "ocr" ? progress.ocrDone / Math.max(1, progress.ocrTotal) : progress.page / progress.pageCount)) * 100) : 0;

  return (
    <section className={styles.wrap}>
      <div className={styles.notice} role="note">
        <strong>이 단계는 모두 내 컴퓨터 안에서 처리됩니다.</strong> PDF 읽기와 OCR은 브라우저에서 실행되고 외부로 전송하지 않습니다.
        이후 단계에서 무료 AI(NVIDIA)로 요약할 때는 입력이 NVIDIA의 모델 개선에 쓰일 수 있고 시험·평가 용도로만 쓸 수 있습니다.
      </div>

      <div className={styles.card}>
        <label className={styles.field}>
          <span>논문 PDF</span>
          <input
            type="file"
            accept="application/pdf,.pdf"
            data-testid="file"
            disabled={busy}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
        </label>

        <div className={styles.options}>
          <label className={styles.field}>
            <span>글자가 없는 쪽(스캔본) 처리</span>
            <select value={ocr} disabled={busy} onChange={(e) => setOcr(e.target.value as OcrMode)} data-testid="ocr-mode">
              <option value="auto">자동: 글자 계층이 없는 쪽만 OCR</option>
              <option value="all">모든 쪽을 OCR (느림)</option>
              <option value="off">OCR 안 함</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>OCR 언어</span>
            <select value={ocrLang} disabled={busy || ocr === "off"} onChange={(e) => setOcrLang(e.target.value as OcrLangChoice)} data-testid="ocr-lang">
              <option value="auto">자동 감지 (첫 쪽이 오래 걸림)</option>
              <option value="kor+eng">한국어 + 영어</option>
              <option value="chi_sim+eng">중국어 간체 + 영어</option>
              <option value="chi_tra+eng">중국어 번체 + 영어</option>
              <option value="eng">영어</option>
            </select>
          </label>
        </div>

        <label className={styles.check}>
          <input type="checkbox" checked={sensitive} disabled={busy} onChange={(e) => setSensitive(e.target.checked)} data-testid="sensitive" />
          <span>
            미발표·민감 자료입니다 <small>(켜 두면 이후 단계에서 이 논문을 외부 AI로 보내지 않습니다. 출판된 논문이면 꺼 두세요)</small>
          </span>
        </label>

        <div className={styles.actions}>
          <button type="button" onClick={start} disabled={!file || busy} data-testid="start">
            {busy ? "처리 중..." : "읽기 시작"}
          </button>
          {status === "running" && (
            <button type="button" className={styles.secondary} onClick={() => abortRef.current?.abort()} data-testid="cancel">
              취소
            </button>
          )}
        </div>
      </div>

      {status === "figures" && (
        <div className={styles.progress} data-testid="progress">
          <progress aria-label="그림·표 처리" />
          <span>{figMessage}</span>
        </div>
      )}
      {status === "running" && progress && (
        <div className={styles.progress} data-testid="progress">
          <progress max={100} value={pct} aria-label="진행률" />
          <span>{progress.message}</span>
        </div>
      )}
      {error && (
        <p className={styles.error} role="alert" data-testid="error">
          {error}
        </p>
      )}

      {result && (
        <div className={styles.card} data-testid="result">
          <h2>읽기 결과</h2>
          <p data-testid="summary">
            {result.fileName} · 총 {result.pageCount}쪽 · 글자 계층 {result.pageCount - ocrPages.length}쪽 · OCR {ocrPages.length}쪽 · 걸린 시간{" "}
            {seconds(result.totalMs)}
            {scripts && scripts.dominant !== "none" && (
              <>
                {" "}
                · 언어:{" "}
                {(["ko", "zh", "en", "other"] as const)
                  .filter((k) => scripts.counts[k] > 0)
                  .map((k) => `${SCRIPT_LABEL[k]} ${scripts.counts[k]}쪽`)
                  .join(", ")}
              </>
            )}
          </p>
          {ocrPages.length > 0 && (
            <p className={styles.warn} data-testid="ocr-warning">
              OCR로 읽은 쪽이 {ocrPages.length}개 있습니다(평균 신뢰도 {avgConfidence}%). 오탈자가 있을 수 있어, 이후 요약에서 근거로 쓸 때 구분해서 다룹니다.
            </p>
          )}
          {saved && (
            <p className={styles.ok} data-testid="saved">
              저장했습니다{saved.duplicate ? " (같은 PDF가 있어 읽기 결과만 갱신)" : ""} · ID <code data-testid="saved-id">{saved.id}</code>
            </p>
          )}
          {figSummary && (
            <p className={styles.ok} data-testid="figures-summary">
              그림 {figSummary.figures}개, 표 {figSummary.tables}개를 찾았습니다
              {figSummary.skipped > 0 ? ` (캡션은 있지만 그림을 찾지 못한 것 ${figSummary.skipped}개)` : ""} ·{" "}
              <a href={`/papers/${saved?.id}`} data-testid="open-paper">
                논문 열어서 확인·수정하기
              </a>
            </p>
          )}

          <div className={styles.tableWrap}>
            <table>
              <thead>
                <tr>
                  <th>쪽</th>
                  <th>방식</th>
                  <th>글자 수</th>
                  <th>언어</th>
                  <th>OCR 신뢰도</th>
                  <th>시간</th>
                </tr>
              </thead>
              <tbody>
                {result.pages.map((p) => (
                  <tr
                    key={p.page}
                    data-testid={`row-${p.page}`}
                    data-source={p.source}
                    data-script={p.script}
                    data-chars={p.charCount}
                    className={p.page === selected ? styles.selected : undefined}
                    onClick={() => setSelected(p.page)}
                  >
                    <td>{p.page}</td>
                    <td>{p.source === "ocr" ? `OCR (${p.ocrLang})` : "글자 계층"}</td>
                    <td>{p.charCount.toLocaleString()}</td>
                    <td>{SCRIPT_LABEL[p.script]}</td>
                    <td>{p.ocrConfidence != null ? `${p.ocrConfidence}%` : "-"}</td>
                    <td>{seconds(p.ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {current && (
            <div>
              <h3>{current.page}쪽 텍스트 미리보기</h3>
              <pre className={styles.preview} data-testid="preview">
                {current.text.slice(0, 4000) || "(글자가 없습니다)"}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
