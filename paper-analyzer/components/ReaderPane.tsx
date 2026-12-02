"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { GOTO_PAGE_EVENT, type GotoPageDetail } from "@/lib/ui/events";
import type { FigureRecord } from "@/lib/storage/figures";
import type { PageSummary } from "@/lib/storage/papers";
import dynamic from "next/dynamic";
import styles from "./ReaderPane.module.css";

// Figure detection and cropping code is only needed once the figures tab is opened.
const FigureSection = dynamic(() => import("./FigureSection"), { loading: () => <p className={styles.hint}>불러오는 중…</p> });

type Tab = "text" | "pdf" | "figures";
type Description = { figureId: string; text: string; model: string; stale: boolean };
type Props = {
  paperId: string;
  pageCount: number;
  pages: PageSummary[];
  figures: FigureRecord[];
  descriptions: Description[];
  visionOn: boolean;
  sensitive: boolean;
};

/**
 * The middle pane: the paper itself. Three views of it: the text read from each page, the original PDF, and the
 * cropped figures and tables. A click on a quotation in the summary opens the text at that page and marks the passage.
 */
export default function ReaderPane({ paperId, pageCount, pages, figures, descriptions, visionOn, sensitive }: Props) {
  const uid = useId();
  const [tab, setTab] = useState<Tab>("text");
  const [texts, setTexts] = useState<Map<number, string> | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [target, setTarget] = useState<{ page: number; quote?: string; seq: number } | null>(null);
  const seq = useRef(0);

  const fetchTexts = useCallback(async (): Promise<Map<number, string> | null> => {
    try {
      const res = await fetch(`/api/papers/${paperId}/pages?view=text`); // revalidated with its ETag
      if (!res.ok) return null;
      const body = (await res.json()) as { pages: { page: number; text: string }[] };
      return new Map(body.pages.map((p) => [p.page, p.text]));
    } catch {
      return null;
    }
  }, [paperId]);

  // The text is the main content of the screen, so it is fetched at once (not embedded in the page itself).
  useEffect(() => {
    let cancelled = false;
    void fetchTexts().then((m) => {
      if (cancelled) return;
      if (m) setTexts(m);
      else setLoadError(true);
    });
    return () => {
      cancelled = true;
    };
  }, [fetchTexts]);

  function retry() {
    setLoadError(false);
    void fetchTexts().then((m) => (m ? setTexts(m) : setLoadError(true)));
  }

  useEffect(() => {
    const onGoto = (e: Event) => {
      const { page, quote } = (e as CustomEvent<GotoPageDetail>).detail;
      setTab("text");
      setTarget({ page, quote, seq: ++seq.current });
    };
    window.addEventListener(GOTO_PAGE_EVENT, onGoto);
    return () => window.removeEventListener(GOTO_PAGE_EVENT, onGoto);
  }, []);

  // Scroll once the text view is on screen and loaded, once per request. The quotation is marked from `target` itself.
  const scrolled = useRef(0);
  useEffect(() => {
    if (!target || tab !== "text" || !texts || scrolled.current === target.seq) return;
    scrolled.current = target.seq;
    document.getElementById(`${uid}-page-${target.page}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [target, tab, texts, uid]);
  const mark = target?.quote ? { page: target.page, quote: target.quote } : null;

  const tabs: { id: Tab; label: string }[] = [
    { id: "text", label: "본문 텍스트" },
    { id: "pdf", label: "원본 PDF" },
    { id: "figures", label: `그림·표 (${figures.length})` },
  ];

  return (
    <div className={styles.reader}>
      <div role="tablist" aria-label="본문 보기" className={styles.tabs}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`${uid}-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`${uid}-panel-${t.id}`} className={tab === t.id ? styles.tabOn : styles.tab} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>

      {tab === "text" && (
        <div role="tabpanel" id={`${uid}-panel-text`} aria-labelledby={`${uid}-tab-text`} className={styles.panel} data-testid="reader-text">
          {!texts && !loadError && <p className={styles.hint}>본문을 불러오는 중…</p>}
          {loadError && (
            <p className={styles.hint} role="alert">
              본문을 불러오지 못했습니다.{" "}
              <button type="button" className={styles.linkBtn} onClick={retry}>
                다시 시도
              </button>
            </p>
          )}
          {texts &&
            pages.map((p) => (
              <section key={p.page} id={`${uid}-page-${p.page}`} className={styles.page} data-testid={`page-text-${p.page}`}>
                <h3 className={styles.pageHead}>
                  <strong>{p.page}쪽</strong> <span>{p.source === "ocr" ? `OCR (신뢰도 ${p.ocrConfidence ?? "?"}%)` : "글자 계층"} · {p.charCount.toLocaleString()}자</span>
                </h3>
                <PageText text={texts.get(p.page) ?? ""} quote={mark?.page === p.page ? mark.quote : undefined} />
              </section>
            ))}
        </div>
      )}

      {tab === "pdf" && (
        <div role="tabpanel" id={`${uid}-panel-pdf`} aria-labelledby={`${uid}-tab-pdf`} className={styles.panelFlush}>
          <iframe src={`/api/papers/${paperId}/pdf`} title="원본 PDF" className={styles.pdf} data-testid="reader-pdf" />
          <p className={styles.hint}>
            PDF가 보이지 않으면 브라우저가 PDF 보기를 지원하지 않는 것입니다. <a href={`/api/papers/${paperId}/pdf`} target="_blank" rel="noreferrer">새 탭에서 열기</a>
          </p>
        </div>
      )}

      {tab === "figures" && (
        <div role="tabpanel" id={`${uid}-panel-figures`} aria-labelledby={`${uid}-tab-figures`} className={styles.panel}>
          <FigureSection paperId={paperId} pageCount={pageCount} initialFigures={figures} initialDescriptions={descriptions} visionOn={visionOn} sensitive={sensitive} />
        </div>
      )}
    </div>
  );
}

/** One page of text. The quoted passage, when it is found word for word, is marked. */
function PageText({ text, quote }: { text: string; quote?: string }) {
  const at = quote ? text.indexOf(quote) : -1;
  if (!text) return <pre className={styles.text}>(글자가 없습니다)</pre>;
  if (!quote || at < 0) return <pre className={styles.text}>{text}</pre>;
  return (
    <pre className={styles.text}>
      {text.slice(0, at)}
      <mark className={styles.mark} data-testid="quote-mark">
        {quote}
      </mark>
      {text.slice(at + quote.length)}
    </pre>
  );
}
