import { getDb, nowIso } from "@/lib/db";
import { EgressBlockedError, sensitivePaperIds } from "@/lib/egress";
import type { AiProvider, ChatMessage, ChatReply, ChatRequest } from "./provider";

export type MockResponder = (messages: ChatMessage[], callIndex: number) => string;

let responder: MockResponder | null = null;
/** For tests: replace the canned answers. Pass null to restore the default. */
export function setMockResponder(fn: MockResponder | null) {
  responder = fn;
}

type Parsed = { page: number; ocr: boolean; text: string };

function pagesFromPrompt(messages: ChatMessage[]): Parsed[] {
  // The paper is in the first user message; later user messages are corrections without the text.
  const user = messages.find((m) => m.role === "user" && m.content.includes("[Page "))?.content ?? "";
  const out: Parsed[] = [];
  const re = /\[Page (\d+)( \(OCR\))?\]\n([\s\S]*?)(?=\n\[Page \d+|$)/g;
  for (let m = re.exec(user); m; m = re.exec(user)) out.push({ page: Number(m[1]), ocr: !!m[2], text: m[3] });
  return out;
}

const firstLine = (p: Parsed | undefined, minLen = 30) =>
  p?.text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length >= minLen && !l.startsWith("[")) ?? p?.text.trim().slice(0, 80) ?? "";

/** A deterministic stand-in for a real model: quotes lines that really exist in the prompt, so verification passes. */
export function defaultMockResponder(messages: ChatMessage[], callIndex: number): string {
  if (messages[0]?.content.includes("논문 질문 답변")) {
    const question = messages.at(-1)?.content ?? "";
    if (question.includes("없는내용")) return JSON.stringify({ answer_ko: "논문에 명시 없음", evidence: [] });
    const p = pagesFromPrompt(messages)[0];
    return JSON.stringify({ answer_ko: `모의 답변입니다. 질문: ${question.slice(0, 40)}`, evidence: p ? [{ page: p.page, quote: firstLine(p).slice(0, 120) }] : [] });
  }
  if (messages.some((m) => m.images?.length)) return "모의 그림 설명입니다. 축과 범례를 읽고 보이는 내용만 적었습니다.";
  if (messages[0]?.content.includes("향후 연구 방향 제안")) {
    const input = JSON.parse(messages.find((m) => m.role === "user")?.content ?? "{}") as { related?: { title: string }[] };
    const first = input.related?.[0]?.title;
    return JSON.stringify({
      suggestions: [
        { title: "논문이 밝힌 한계를 다른 조건에서 확인", rationale: "모의 제안입니다. 논문의 한계에서 이어집니다.", basis: ["stated", "trend"] },
        { title: "과거 연구와 결합한 후속 실험", rationale: "모의 제안입니다.", basis: ["history"] },
      ],
      history: first
        ? { themes: ["모의 주제"], suggestion: `${first}와 이어서 확장하는 연구를 해 볼 수 있습니다.` }
        : { themes: [], suggestion: "아직 비교할 과거 기록이 부족합니다." },
    });
  }
  const scenario = process.env.AI_MOCK_SCENARIO ?? "good";
  if (scenario === "bad-json" && callIndex === 0) return "죄송합니다. 다음은 요약입니다: (JSON 아님)";

  const pages = pagesFromPrompt(messages);
  const at = (i: number) => pages[Math.min(i, pages.length - 1)];
  const user = messages.find((m) => m.role === "user")?.content ?? "";
  const firstCategory = /\[카테고리 후보\]\n- ([^\n]+)/.exec(user)?.[1] ?? null;
  const fabricated = scenario === "always-bad-quotes" || (scenario === "bad-quotes" && callIndex === 0);

  const section = (label: string, pageIdx: number, figures: string[] = []) => {
    const p = at(pageIdx);
    const quote = fabricated ? "This sentence does not appear anywhere in the paper at all." : firstLine(p).slice(0, 120);
    return { status: "found", text_ko: `${label}에 대한 모의 요약입니다.`, evidence: [{ page: p?.page ?? 1, quote }], figures };
  };

  return JSON.stringify({
    meta: {
      title: firstLine(pages[0], 8).slice(0, 120) || "Mock title",
      year: 2025,
      language: "en",
      keywords_en: ["human-robot collaboration", "function allocation"],
      category: { choice: firstCategory, proposal: firstCategory ? null : "모의 분류" },
    },
    sections: {
      abstract: section("초록", 0),
      intro: section("서론", 0, ["Figure 1"]),
      method: section("실험방법", 1, ["Figure 2", "Table 1"]),
      measure: section("측정방법", 1),
      result: section("결과", 2, ["Figure 3"]),
      future: { status: "not_stated", text_ko: "논문에 명시 없음", evidence: [], figures: [] },
    },
  });
}

let calls = 0;

export class MockProvider implements AiProvider {
  readonly id = "mock" as const;
  readonly local = false;
  constructor(readonly model: string) {}

  async chat(req: ChatRequest): Promise<ChatReply> {
    // Behave like the real thing with respect to the guardrail, and leave the same trail in the egress log.
    const blocked = sensitivePaperIds(req.paperIds);
    getDb()
      .prepare("INSERT INTO egress_log (at, destination, kind, paper_id, bytes, allowed, reason) VALUES (?, 'mock.invalid', 'ai-chat', ?, ?, ?, ?)")
      .run(nowIso(), req.paperIds[0] ?? null, JSON.stringify(req.messages).length, blocked.length ? 0 : 1, blocked.length ? "sensitive paper" : null);
    if (blocked.length) throw new EgressBlockedError("미발표·민감 자료로 표시된 논문은 외부 서비스로 보내지 않습니다.", "sensitive");
    return { text: (responder ?? defaultMockResponder)(req.messages, calls++) };
  }
}

/** For tests: restart the call counter used by the scenarios. */
export function resetMockCalls() {
  calls = 0;
}
