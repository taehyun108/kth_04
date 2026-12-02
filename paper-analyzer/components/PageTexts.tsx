"use client";

import { useState } from "react";
import type { PageSummary } from "@/lib/storage/papers";

type Props = { paperId: string; pages: PageSummary[] };

/**
 * The text read from each page. Only the per-page summary comes with the screen; the text itself (which can be
 * hundreds of kilobytes for a long paper) is fetched once, the first time any page is opened.
 */
export default function PageTexts({ paperId, pages }: Props) {
  const [texts, setTexts] = useState<Map<number, string> | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");

  async function load() {
    if (texts || state === "loading") return;
    setState("loading");
    try {
      const res = await fetch(`/api/papers/${paperId}/pages?view=text`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { pages: { page: number; text: string }[] };
      setTexts(new Map(body.pages.map((p) => [p.page, p.text])));
      setState("idle");
    } catch {
      setState("error");
    }
  }

  return (
    <section aria-labelledby="text-h">
      <h2 id="text-h">읽은 본문</h2>
      {pages.map((p) => (
        <details key={p.page} data-testid={`page-text-${p.page}`} onToggle={(e) => e.currentTarget.open && void load()}>
          <summary>
            {p.page}쪽 · {p.source === "ocr" ? `OCR (신뢰도 ${p.ocrConfidence ?? "?"}%)` : "글자 계층"} · {p.charCount.toLocaleString()}자
          </summary>
          {texts ? (
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{texts.get(p.page) || "(글자가 없습니다)"}</pre>
          ) : (
            <p role="status">{state === "error" ? "본문을 불러오지 못했습니다. 닫았다가 다시 열어 보세요." : "불러오는 중…"}</p>
          )}
        </details>
      ))}
    </section>
  );
}
