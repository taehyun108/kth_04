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
