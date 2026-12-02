import { z } from "zod";
import { extractJson } from "./json";
import { fitPages } from "./prompt";
import { AiError, createProvider, type AiProvider, type ChatMessage } from "./provider";
import { sanitizePages } from "./sanitize";
import { verifyQuote } from "./verify";
import { EgressBlockedError } from "@/lib/egress";
import { getPaper, readPages } from "@/lib/storage/papers";

export class ChatError extends Error {
  constructor(
    message: string,
    readonly code: "not-found" | "no-text" | "invalid-output" | "bad-request" = "invalid-output",
  ) {
    super(message);
  }
}

export const CHAT_MARKER = "논문 질문 답변";
const MAX_QUESTION = 1000;
const MAX_HISTORY_TURNS = 6;

const SYSTEM = `당신은 사용자가 읽고 있는 논문 한 편에 대해 한국어로 질문에 답하는 보조원입니다. (${CHAT_MARKER})

규칙
1. 답은 아래 [논문 본문]에 있는 내용만 근거로 합니다. 본문에 없으면 answer_ko에 "논문에 명시 없음"이라고 쓰고 evidence는 빈 배열로 둡니다. 일반 지식으로 채우거나 추측하지 않습니다.
2. 답한 내용마다 근거를 evidence에 넣습니다. quote는 본문에서 한 줄 그대로 복사한 원문(번역 금지, 120자 이내), page는 그 문장이 있는 [Page N]의 N입니다.
3. 숫자와 고유명사는 본문에 있는 그대로 옮깁니다.
4. 답은 한국어로, 간결하게(6문장 이내).
5. 이전 대화는 맥락 참고용입니다. 근거는 항상 본문에서 새로 고릅니다.
6. 출력은 JSON 객체 하나만(설명, 코드 블록 금지).

JSON 형식
{"answer_ko":string,"evidence":[{"page":number,"quote":string}]}`;

const modelSchema = z.object({
  answer_ko: z.string().min(1).max(6000),
  evidence: z.array(z.object({ page: z.number().int().min(1).max(5000), quote: z.string().min(1).max(600) })).max(6).default([]),
});

export const turnSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(6000) });
export type Turn = z.infer<typeof turnSchema>;

export type ChatAnswer = {
  answer: string;
  evidence: { page: number; quote: string; verified: boolean; ocr: boolean }[];
  /** "none" when the paper does not say; otherwise how many quotations were found in the text. */
  verification: "verified" | "partial" | "unverified" | "none";
  model: string;
};

/**
 * Answers one question about one paper. Nothing is stored: the screen keeps the conversation and sends the last
 * few turns back each time. Quotations are checked against the paper's text, as in the summary.
 */
export async function askPaper(paperId: string, question: string, history: Turn[], opts: { provider?: AiProvider; signal?: AbortSignal } = {}): Promise<ChatAnswer> {
  const q = question.trim();
  if (!q) throw new ChatError("질문을 입력해 주세요.", "bad-request");
  if (q.length > MAX_QUESTION) throw new ChatError(`질문은 ${MAX_QUESTION}자 이내로 써 주세요.`, "bad-request");
  const paper = getPaper(paperId);
  if (!paper) throw new ChatError("논문을 찾지 못했습니다.", "not-found");
  const provider = opts.provider ?? createProvider();
  if (paper.sensitive && !provider.local) {
    throw new EgressBlockedError("미발표·민감 자료로 표시된 논문은 외부 AI로 보내지 않아 질문할 수 없습니다.", "sensitive");
  }
  const extraction = await readPages(paperId);
  if (!extraction || extraction.pages.every((p) => p.charCount === 0)) throw new ChatError("읽어 낸 글자가 없습니다.", "no-text");

  // Same rule as the summary: only a local model sees the original text.
  const pages = provider.local
    ? extraction.pages.map((p) => ({ page: p.page, text: p.text, ocr: p.source === "ocr" }))
    : sanitizePages(extraction.pages).pages;
  const { text, truncatedPages } = fitPages(pages);
  const note = truncatedPages.length ? `\n[참고] 분량 때문에 ${truncatedPages.join(", ")}쪽은 포함하지 못했습니다.` : "";

  const recent = history.slice(-MAX_HISTORY_TURNS * 2);
  const messages: ChatMessage[] = [
    { role: "system", content: SYSTEM },
    { role: "user", content: `[논문 본문]\n${text}${note}` },
    { role: "assistant", content: "본문을 읽었습니다. 질문해 주세요." },
    ...recent.map((t) => ({ role: t.role, content: t.content })),
    { role: "user", content: q },
  ];

  let reply = await provider.chat({ messages, paperIds: [paperId], temperature: 0.2, maxTokens: 1500, signal: opts.signal });
  let parsed = parse(reply.text);
  if (!parsed) {
    // One correction round, as in the summary.
    messages.push({ role: "assistant", content: reply.text.slice(0, 4000) }, { role: "user", content: "형식이 올바르지 않습니다. 지정한 JSON 객체 하나만 다시 출력해 주세요." });
    reply = await provider.chat({ messages, paperIds: [paperId], temperature: 0.1, maxTokens: 1500, signal: opts.signal });
    parsed = parse(reply.text);
  }
  if (!parsed) throw new ChatError("모델이 올바른 형식으로 답하지 않았습니다. 다시 시도해 주세요.");

  const ocrPages = new Set(pages.filter((p) => p.ocr).map((p) => p.page));
  const evidence = parsed.evidence.map((e) => {
    const r = verifyQuote(e.quote, pages, e.page);
    const page = r.page ?? e.page;
    return { page, quote: e.quote, verified: r.verified, ocr: ocrPages.has(page) };
  });
  const ok = evidence.filter((e) => e.verified).length;
  const verification = evidence.length === 0 ? "none" : ok === evidence.length ? "verified" : ok === 0 ? "unverified" : "partial";
  return { answer: parsed.answer_ko, evidence, verification, model: provider.model };
}

function parse(text: string): z.infer<typeof modelSchema> | null {
  const json = extractJson(text);
  if (json === null) return null;
  const r = modelSchema.safeParse(json);
  return r.success ? r.data : null;
}

export { AiError };
