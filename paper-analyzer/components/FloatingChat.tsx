"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import PageLink from "./PageLink";
import styles from "./FloatingChat.module.css";

type Evidence = { page: number; quote: string; verified: boolean; ocr: boolean };
type Msg = { role: "user" | "assistant"; content: string; evidence?: Evidence[]; verification?: string };
type Props = { paperId: string; sensitive: boolean; hasText: boolean; aiConfigured: boolean; aiProblem: string | null; local: boolean };

const BADGE: Record<string, string> = { verified: "근거 확인됨", partial: "일부만 확인됨", unverified: "근거 확인 안 됨", none: "논문에 명시 없음" };

/**
 * A chat button that floats over the paper screen. Questions are answered from this paper's text only, with
 * quotations checked against it. The conversation lives in this component: it is not stored anywhere.
 */
export default function FloatingChat({ paperId, sensitive, hasText, aiConfigured, aiProblem, local }: Props) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const blocked = sensitive && !local;
  const disabledReason = blocked
    ? "미발표·민감 자료로 표시된 논문이라 외부 AI로 보내지 않습니다. 로컬 모델을 설정하면 질문할 수 있습니다."
    : !hasText
      ? "읽어 낸 글자가 없어 질문할 수 없습니다."
      : !aiConfigured
        ? (aiProblem ?? "AI 설정이 완료되지 않았습니다.")
        : "";

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy, open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(e: FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy || disabledReason) return;
    const history = msgs.map((m) => ({ role: m.role, content: m.content }));
    setMsgs((m) => [...m, { role: "user", content: question }]);
    setQ("");
    setBusy(true);
    setError("");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await fetch(`/api/papers/${paperId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history }),
        signal: controller.signal,
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "답을 받지 못했습니다.");
      setMsgs((m) => [...m, { role: "assistant", content: body.answer, evidence: body.evidence, verification: body.verification }]);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!open && (
        <button type="button" className={styles.fab} onClick={() => setOpen(true)} aria-label="논문에 질문하기" data-testid="chat-open">
          💬 질문
        </button>
      )}
      {open && (
        <aside className={styles.panel} role="dialog" aria-label="논문 질문 채팅" data-testid="chat-panel">
          <header className={styles.head}>
            <strong>이 논문에 질문하기</strong>
            <span>
              <button type="button" onClick={() => setMsgs([])} disabled={busy || msgs.length === 0} data-testid="chat-clear">
                새 대화
              </button>
              <button type="button" onClick={() => setOpen(false)} aria-label="닫기" data-testid="chat-close">
                ✕
              </button>
            </span>
          </header>

          <div className={styles.body} aria-live="polite">
            {msgs.length === 0 && !disabledReason && (
              <p className={styles.hint}>이 논문 본문만 근거로 답합니다. 본문에 없으면 &quot;논문에 명시 없음&quot;이라고 답합니다. 대화는 저장되지 않으며, 창을 닫아도 이 화면에 있는 동안은 유지됩니다.</p>
            )}
            {disabledReason && (
              <p className={styles.notice} data-testid="chat-disabled">
                {disabledReason}
              </p>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === "user" ? styles.user : styles.bot} data-testid={`chat-msg-${m.role}`} data-verification={m.verification}>
                {m.content.split(/\n+/).map((line, j) => (
                  <p key={j}>{line}</p>
                ))}
                {m.role === "assistant" && m.verification && (
                  <>
                    <span className={`${styles.badge} ${styles[m.verification]}`}>{BADGE[m.verification]}</span>
                    {m.evidence && m.evidence.length > 0 && (
                      <details className={styles.evidence}>
                        <summary>근거 {m.evidence.length}개</summary>
                        <ul>
                          {m.evidence.map((e, k) => (
                            <li key={k} className={e.verified ? undefined : styles.bad}>
                              <PageLink page={e.page} quote={e.quote} />
                              {e.ocr ? " (OCR)" : ""} {e.verified ? "✓" : "✗ 본문에서 확인 안 됨"} “{e.quote}”
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                )}
              </div>
            ))}
            {busy && (
              <p className={styles.hint} role="status" data-testid="chat-busy">
                AI가 논문을 읽고 답하는 중...
              </p>
            )}
            {error && (
              <p className={styles.notice} role="alert" data-testid="chat-error">
                {error}
              </p>
            )}
            <div ref={endRef} />
          </div>

          <form className={styles.form} onSubmit={send}>
            <textarea
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) void send(e);
              }}
              placeholder="예: 이 연구의 표본 수는 몇 명인가요?"
              rows={2}
              maxLength={1000}
              disabled={!!disabledReason}
              aria-label="질문"
              data-testid="chat-input"
            />
            <button type="submit" disabled={busy || !q.trim() || !!disabledReason} data-testid="chat-send">
              보내기
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
