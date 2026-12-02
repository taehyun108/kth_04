import type { ChatMessage } from "./provider";
import type { CleanPage } from "./sanitize";

/** Bump when the prompt or the output format changes, so stored analyses say which version made them. */
export const PROMPT_VERSION = "analysis-2";

/** About 40-70k tokens. Longer papers lose their last pages (reported to the user). */
export const MAX_PROMPT_CHARS = 150_000;

const SYSTEM = `당신은 학술 논문을 구조화해 한국어로 정리하는 연구 보조원입니다.

규칙
1. [논문 본문]에 있는 내용만 사용합니다. 본문에 없는 것은 추측하지 말고 status를 "not_stated"로 하고 text_ko에 "논문에 명시 없음"이라고 씁니다.
2. status가 "found"인 항목에는 evidence를 1~4개 붙입니다. evidence.quote는 본문에서 그대로 복사한 원문 문장(언어, 철자, 부호를 바꾸지 않고 번역하지 않음, 최대 200자)이고, evidence.page는 그 문장이 있는 [Page N]의 N입니다.
3. text_ko는 한국어로 쓰고, 전문 용어는 "한국어 용어(English term)" 형태로 적습니다. 숫자, 단위, 표본 수는 본문 그대로 옮깁니다.
4. "(OCR)"이 붙은 쪽은 글자 인식 오류가 있을 수 있습니다. 확신이 없으면 그 쪽을 근거로 삼지 마세요.
5. 본문이 영어, 중국어, 한국어 중 어느 것이어도 출력은 한국어입니다. 이중 언어 PDF는 한쪽 언어판만 근거로 삼아도 됩니다.
6. 항목
   - abstract: 초록. 논문의 요약.
   - intro: 서론. 배경, 해결하려는 문제, 연구 목적.
   - method: 실험방법. 대상, 절차, 장비, 조건, 데이터.
   - measure: 측정방법. 측정한 변수와 지표, 분석·통계 방법.
   - result: 결과. 핵심 수치와 발견.
   - future: 향후 연구. 논문 스스로 밝힌 한계와 향후 연구만. 당신의 제안을 섞지 않습니다.
7. figures에는 그 항목의 설명과 직접 관련된 그림·표를 본문이 쓰는 표기 그대로 적습니다(예: "Figure 3", "Table 2", "图 1", "그림 2"). 없으면 빈 배열.
8. meta.keywords_en은 이 논문의 연구 주제를 나타내는 영어 키워드 3~5개입니다(학술 DB 검색에 쓰이므로 일반적인 영어 표현으로).
9. meta.category.choice는 [카테고리 후보] 중 가장 맞는 하나를 후보에 적힌 경로 그대로(예: "배터리 › 양극재 › 삼원계") 고른 것입니다. 맞는 것이 없으면 null로 두고 proposal에 새 카테고리 경로를 큰 분류부터 ">"로 이어 제안합니다(예: "배터리 > 양극재 > 삼원계", 단계당 20자 이내, 한국어, 최대 3단계). 기존 분류 아래에 둘 수 있으면 그 경로를 앞부분에 씁니다. 후보가 비어 있으면 proposal만 씁니다.
10. 출력은 JSON 객체 하나만 출력합니다. 설명, 코드 블록 표시, 생각 과정은 출력하지 않습니다.

JSON 형식
{"meta":{"title":string,"year":number|null,"language":"ko"|"en"|"zh"|"other","keywords_en":[string],"category":{"choice":string|null,"proposal":string|null}},
 "sections":{"abstract":S,"intro":S,"method":S,"measure":S,"result":S,"future":S}}
S = {"status":"found"|"not_stated","text_ko":string,"evidence":[{"page":number,"quote":string}],"figures":[string]}`;

export type PromptInput = { pages: CleanPage[]; categories: string[]; notes?: string[] };

/** Fits the paper into the budget, in page order. Returns the text and the pages that did not fit. */
export function fitPages(pages: CleanPage[], budget: number = MAX_PROMPT_CHARS): { text: string; truncatedPages: number[] } {
  let used = 0;
  const parts: string[] = [];
  const truncatedPages: number[] = [];
  for (const p of pages) {
    const header = `[Page ${p.page}${p.ocr ? " (OCR)" : ""}]\n`;
    const body = p.text.trim() ? p.text : "(글자 없음)";
    if (used + header.length + body.length > budget) {
      truncatedPages.push(p.page);
      continue;
    }
    parts.push(header + body);
    used += header.length + body.length;
  }
  return { text: parts.join("\n"), truncatedPages };
}

export function buildMessages(input: PromptInput): { messages: ChatMessage[]; truncatedPages: number[] } {
  const { text, truncatedPages } = fitPages(input.pages);
  const cats = input.categories.length ? input.categories.map((c) => `- ${c}`).join("\n") : "(없음)";
  const notes = [...(input.notes ?? []), truncatedPages.length ? `분량 때문에 ${truncatedPages.join(", ")}쪽은 포함하지 못했습니다.` : ""].filter(Boolean);
  const user = `[카테고리 후보]\n${cats}\n\n${notes.length ? `[참고]\n${notes.join("\n")}\n\n` : ""}[논문 본문]\n${text}`;
  return { messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }], truncatedPages };
}

export const feedbackInvalid = (problem: string): string =>
  `직전 응답이 형식 검증에 실패했습니다: ${problem}\n위 JSON 형식을 정확히 지켜서 JSON 객체 하나만 다시 출력하세요.`;

export const feedbackQuotes = (bad: { section: string; quote: string }[]): string =>
  `다음 인용문(quote)은 본문에서 그대로 찾을 수 없습니다:\n${bad.map((b) => `- (${b.section}) ${b.quote.slice(0, 120)}`).join("\n")}\n본문에서 문장을 글자 그대로 복사해 고치세요. 근거를 찾을 수 없는 내용은 evidence에서 빼고, 본문에 없는 내용이면 status를 "not_stated"로 바꾸세요. 같은 JSON 형식으로 전체를 다시 출력하세요.`;
