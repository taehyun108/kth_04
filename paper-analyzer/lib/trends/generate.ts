import { latestAnalysis } from "@/lib/ai/analyze";
import { extractJson } from "@/lib/ai/json";
import { createProvider, type AiProvider, type ChatMessage } from "@/lib/ai/provider";
import { getDb, nowIso } from "@/lib/db";
import { EgressBlockedError } from "@/lib/egress";
import { getPaper } from "@/lib/storage/papers";
import { getSetting } from "@/lib/settings";
import { futureModelSchema, type FutureReport, type TrendResult } from "./future";
import type { Embedder } from "@/lib/ai/embed";
import { similarityMap } from "./embeddings";
import { relatedPapers } from "./history";
import { fetchTrends, TrendError } from "./openalex";

export class FutureError extends Error {
  constructor(
    message: string,
    readonly code: "not-found" | "analysis-required" | "invalid-output" | "busy" = "invalid-output",
  ) {
    super(message);
  }
}

const SYSTEM = `당신은 연구 방향을 제안하는 보조원입니다. 사용자가 방금 분석한 논문과, 최근 연구 동향 수치, 그리고 사용자가 예전에 읽은 논문들의 요약이 JSON으로 주어집니다. 이 입력만 근거로 아래를 만듭니다. (향후 연구 방향 제안)

규칙
1. suggestions: 이 논문 다음에 할 만한 연구 방향 2~3개. 각 항목은 title(한 줄)과 rationale(한국어, 300자 이내)을 갖습니다. 논문이 스스로 밝힌 한계(stated_future)에서 이어지는 것을 우선합니다.
2. basis: 그 제안이 어떤 입력에 근거하는지 "stated"(논문이 밝힌 한계), "trend"(연구 동향 수치), "history"(과거 논문) 중에서 고릅니다. 근거가 없는 항목은 만들지 않습니다.
3. 숫자와 논문 제목은 입력에 있는 것만 인용합니다. 지어내지 마세요. 동향에서 최근 연도는 색인이 늦어 적게 나올 수 있으니 그것만으로 감소를 단정하지 않습니다.
4. history: related가 비어 있으면 themes는 빈 배열로 하고 suggestion에 "아직 비교할 과거 기록이 부족합니다."라고 씁니다. 비어 있지 않으면 themes에 과거 논문들에서 반복되는 주제(최대 4개), suggestion에 "내 연구 흐름에서 이어갈 다음 연구"를 한국어로 2~4문장 씁니다. relevant가 true인 논문을 더 중요하게 반영합니다.
5. 출력은 JSON 객체 하나만 출력합니다(설명, 코드 블록, 생각 과정 금지).

JSON 형식
{"suggestions":[{"title":string,"rationale":string,"basis":["stated"|"trend"|"history"]}],"history":{"themes":[string],"suggestion":string}}`;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

const running = new Set<string>();

export type FutureOptions = { keywords?: string[]; provider?: AiProvider; embedder?: Embedder | null; years?: number; forceTrends?: boolean; sleep?: (ms: number) => Promise<void> };

/**
 * Builds the four-part "future research" report for an analysed paper: what the paper says itself, publication
 * trends from OpenAlex (numbers come from code), AI-proposed directions, and the link to the user's earlier papers.
 * Only summaries and keywords of earlier papers are sent, and never those of sensitive papers.
 */
export async function generateFuture(paperId: string, opts: FutureOptions = {}): Promise<{ id: number; report: FutureReport }> {
  const paper = getPaper(paperId);
  if (!paper) throw new FutureError("논문을 찾지 못했습니다.", "not-found");
  const latest = latestAnalysis(paperId);
  if (!latest) throw new FutureError("먼저 AI 요약을 만들어 주세요. 향후 연구 분석은 그 결과를 바탕으로 합니다.", "analysis-required");
  if (running.has(paperId)) throw new FutureError("이미 만드는 중입니다.", "busy");
  running.add(paperId);
  try {
    const analysis = latest.analysis;
    const provider = opts.provider ?? createProvider();
    // Refuse up front: no point querying trends for a paper whose summary may not be sent to this AI anyway.
    if (paper.sensitive && !provider.local) {
      throw new EgressBlockedError("미발표·민감 자료로 표시된 논문은 외부 AI로 보내지 않아 향후 연구 분석을 만들 수 없습니다.", "sensitive");
    }
    const notes: string[] = [];

    // Part 2: trends. A failure here is reported on the page, not fatal.
    const manual = !!opts.keywords?.length;
    const keywords = (opts.keywords?.length ? opts.keywords : paper.keywords).slice(0, 5);
    const years = opts.years ?? (Number(getSetting("trends.years")) || 3);
    let trends: TrendResult | null = null;
    let trendsError: string | null = null;
    try {
      trends = await fetchTrends(keywords, { years, paperId, manual, force: opts.forceTrends, sleep: opts.sleep });
    } catch (err) {
      trendsError = err instanceof EgressBlockedError ? "미발표·민감 자료의 키워드는 외부로 보내지 않아 동향을 조회하지 않았습니다. 키워드를 직접 입력하면 조회할 수 있습니다." : err instanceof TrendError ? err.message : "연구 동향을 가져오지 못했습니다.";
      notes.push(trendsError);
    }

    // Part 4 input: earlier papers (never sensitive ones)
    let similarity: Map<string, number> | undefined;
    try {
      similarity = (await similarityMap(paperId, { embedder: opts.embedder })) ?? undefined;
    } catch {
      notes.push("의미 기반 유사도 계산에 실패해 키워드 일치만으로 과거 논문을 찾았습니다.");
    }
    const related = relatedPapers(paperId, { limit: 5, similarity });
    const summaries = new Map<string, string>();
    for (const r of related) {
      const a = (
        getDb().prepare("SELECT json_extract(result_json, '$.sections.abstract.text_ko') AS abstract FROM analyses WHERE paper_id = ? ORDER BY id DESC LIMIT 1").get(r.paperId) as
          | { abstract: string | null }
          | undefined
      )?.abstract;
      if (a) summaries.set(r.paperId, clip(a, 300));
    }

    const input = {
      paper: { title: paper.title, abstract_ko: clip(analysis.sections.abstract.text_ko, 600), result_ko: clip(analysis.sections.result.text_ko, 500), stated_future: analysis.sections.future.status === "found" ? clip(analysis.sections.future.text_ko, 800) : "논문에 명시 없음" },
      trends: trends ? { period: `${trends.fromYear}-${trends.toYear}`, keywords: trends.keywords.map((k) => ({ keyword: k.keyword, per_year: k.perYear, total: k.total, top_works: k.topWorks.map((w) => ({ title: w.title, year: w.year, cited_by: w.citedBy })) })) } : "조회 실패 또는 없음",
      related: related.map((r) => ({ title: r.title, category: r.category, keywords: r.sharedKeywords, relevant: r.relevant, abstract_ko: summaries.get(r.paperId) ?? "" })),
    };
    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM },
      { role: "user", content: JSON.stringify(input) },
    ];
    const paperIds = [paperId, ...related.map((r) => r.paperId)];

    let out: ReturnType<typeof futureModelSchema.parse> | null = null;
    for (let call = 0; call < 2 && !out; call++) {
      const reply = await provider.chat({ messages, paperIds, maxTokens: 3000 });
      const json = extractJson(reply.text);
      const parsed = futureModelSchema.safeParse(json);
      if (parsed.success) out = parsed.data;
      else {
        const problem = json === null ? "JSON 객체를 찾지 못했습니다." : `${parsed.error.issues[0]?.path.join(".")}: ${parsed.error.issues[0]?.message}`;
        notes.push(`형식 오류 (${problem})`);
        messages.push({ role: "assistant", content: reply.text.slice(0, 4000) }, { role: "user", content: `형식 검증에 실패했습니다: ${problem}\n같은 JSON 형식으로 다시 출력하세요.` });
      }
    }
    if (!out) throw new FutureError("모델이 올바른 형식으로 답하지 않았습니다.", "invalid-output");

    const report: FutureReport = {
      generatedAt: nowIso(),
      analysisId: latest.id,
      stated: { status: analysis.sections.future.status, text_ko: analysis.sections.future.text_ko, evidence: analysis.sections.future.evidence },
      trends,
      trendsError,
      suggestions: out.suggestions,
      history: { related, themes: out.history.themes, suggestion: out.history.suggestion, usedPapers: related.length },
      provider: provider.id,
      model: provider.model,
      notes,
    };
    const id = Number(getDb().prepare("INSERT INTO future_reports (paper_id, analysis_id, result_json, created_at) VALUES (?, ?, ?, ?)").run(paperId, latest.id, JSON.stringify(report), report.generatedAt).lastInsertRowid);
    return { id, report };
  } finally {
    running.delete(paperId);
  }
}
