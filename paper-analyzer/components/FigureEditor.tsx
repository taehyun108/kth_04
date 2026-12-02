"use client";

import { useEffect, useRef, useState } from "react";
import { cropRect, renderPageForView } from "@/lib/figures/browser/crop";
import type { Rect } from "@/lib/figures/detect";
import type { FigureRecord } from "@/lib/storage/figures";
import styles from "./FigureEditor.module.css";

type Props = {
  paperId: string;
  pageCount: number;
  /** The figure to adjust, or null to add one by hand. */
  figure: FigureRecord | null;
  getPdf: () => Promise<ArrayBuffer>;
  onClose: () => void;
  onSaved: () => void;
};

const VIEW_SCALE = 1.4;

export default function FigureEditor({ paperId, pageCount, figure, getPdf, onClose, onSaved }: Props) {
  const [page, setPage] = useState(figure?.page ?? 1);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [rect, setRect] = useState<Rect | null>(figure ? { x: figure.x, y: figure.y, w: figure.w, h: figure.h } : null);
  const [kind, setKind] = useState<"figure" | "table">(figure?.kind ?? "figure");
  const [number, setNumber] = useState<number>(figure?.number ?? 1);
  const [caption, setCaption] = useState(figure?.caption ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const holder = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bytes = await getPdf();
        const view = await renderPageForView(bytes, page, VIEW_SCALE);
        if (cancelled) return;
        view.canvas.style.width = "100%";
        view.canvas.style.height = "auto";
        view.canvas.style.display = "block";
        holder.current?.replaceChildren(view.canvas);
        setSize({ w: view.widthPt, h: view.heightPt });
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page, getPdf]);

  function toPoints(e: React.PointerEvent): { x: number; y: number } {
    const box = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * (size?.w ?? 1);
    const y = ((e.clientY - box.top) / box.height) * (size?.h ?? 1);
    return { x: Math.max(0, Math.min(size?.w ?? 0, x)), y: Math.max(0, Math.min(size?.h ?? 0, y)) };
  }

  function down(e: React.PointerEvent) {
    if (!size) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = toPoints(e);
    setRect({ ...drag.current, w: 0, h: 0 });
  }
  function move(e: React.PointerEvent) {
    const start = drag.current;
    if (!start) return;
    const p = toPoints(e);
    setRect({ x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) });
  }
  function up() {
    drag.current = null;
  }

  async function save() {
    if (!rect || rect.w < 12 || rect.h < 8) {
      setError("그림·표 영역을 드래그해서 지정해 주세요.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { png, rect: final } = await cropRect(await getPdf(), page, rect);
      const label = `${kind === "figure" ? "Figure" : "Table"} ${number}`;
      const body = { kind, number, label: figure?.label && figure.kind === kind && figure.number === number ? figure.label : label, page, ...final, caption };
      const form = new FormData();
      form.set("figures", JSON.stringify(body));
      form.set("img:new", png, "crop.png");
      const url = figure ? `/api/papers/${paperId}/figures/${figure.id}` : `/api/papers/${paperId}/figures`;
      const res = await fetch(url, { method: figure ? "PATCH" : "POST", body: form });
      if (!res.ok) throw new Error((await res.json()).error ?? "저장하지 못했습니다.");
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const pct = (v: number, total: number) => `${(v / total) * 100}%`;

  return (
    <dialog ref={dialog} className={styles.dialog} onClose={onClose} data-testid="figure-editor">
      <h2>{figure ? `${figure.label} 영역 수정` : "그림·표 직접 추가"}</h2>
      <p className={styles.hint}>쪽 위에서 마우스로 드래그해 영역을 지정하세요. 다시 드래그하면 새로 지정됩니다.</p>

      <div className={styles.controls}>
        <label>
          쪽{" "}
          <select value={page} onChange={(e) => setPage(Number(e.target.value))} data-testid="editor-page">
            {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          종류{" "}
          <select value={kind} onChange={(e) => setKind(e.target.value as "figure" | "table")} data-testid="editor-kind">
            <option value="figure">그림</option>
            <option value="table">표</option>
          </select>
        </label>
        <label>
          번호 <input type="number" min={0} max={999} value={number} onChange={(e) => setNumber(Number(e.target.value))} data-testid="editor-number" />
        </label>
      </div>
      <label className={styles.caption}>
        캡션
        <textarea value={caption} onChange={(e) => setCaption(e.target.value)} rows={2} data-testid="editor-caption" />
      </label>

      <div className={styles.stage}>
        <div ref={holder} />
        {size && (
          <div className={styles.overlay} onPointerDown={down} onPointerMove={move} onPointerUp={up} data-testid="editor-overlay">
            {rect && rect.w > 0 && rect.h > 0 && (
              <div
                className={styles.rect}
                style={{ left: pct(rect.x, size.w), top: pct(rect.y, size.h), width: pct(rect.w, size.w), height: pct(rect.h, size.h) }}
                data-testid="editor-rect"
              />
            )}
          </div>
        )}
      </div>

      {error && (
        <p className={styles.error} role="alert" data-testid="editor-error">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" onClick={save} disabled={busy || !rect} data-testid="editor-save">
          {busy ? "저장 중..." : "이 영역으로 저장"}
        </button>
        <button type="button" className={styles.secondary} onClick={() => dialog.current?.close()} disabled={busy} data-testid="editor-cancel">
          취소
        </button>
      </div>
    </dialog>
  );
}
