import { getDb, nowIso } from "@/lib/db";
import { readPages } from "@/lib/storage/papers";
import { getPaper } from "@/lib/storage/papers";
import { applyAnalysisCategory } from "@/lib/records";
import { extractJson } from "./json";
import { buildMessages, feedbackInvalid, feedbackQuotes, PROMPT_VERSION } from "./prompt";
import { AiError, createProvider, type AiProvider, type ChatMessage } from "./provider";
import { sanitizePages } from "./sanitize";
import {
  modelOutputSchema,
  SECTION_KEYS,
  type CheckedEvidence,
  type CheckedSection,
  type ModelOutput,
  type SectionKey,
  type StoredAnalysis,
  type Verification,
} from "./schema";
import { verifyQuote } from "./verify";

export class AnalysisError extends Error {
  constructor(
    message: string,
    readonly code: "not-found" | "sensitive" | "no-text" | "invalid-output" | "busy" = "invalid-output",
  ) {
    super(message);
  }
}

const MAX_CALLS = 3;
const QUOTE_RETRY_BELOW = 0.8; // re-ask only when fewer than 80% of quotations could be verified

type Checked = {
  sections: Record<SectionKey, CheckedSection>;
  ratio: number;
  bad: { section: string; quote: string }[];
  ocrEvidence: number;
};

function verification(ev: CheckedEvidence[], status: "found" | "not_stated"): Verification {
  if (ev.length === 0) return status === "found" ? "unverified" : "none";
  const ok = ev.filter((e) => e.verified).length;
  return ok === ev.length ? "verified" : ok === 0 ? "unverified" : "partial";
}

/** Checks every quotation against the paper's text. Evidence found on another page gets its page number corrected. */
export function checkEvidence(output: ModelOutput, pages: { page: number; text: string; ocr: boolean }[]): Checked {
  const ocrPages = new Set(pages.filter((p) => p.ocr).map((p) => p.page));
  const bad: Checked["bad"] = [];
  let total = 0;
  let good = 0;
  let ocrEvidence = 0;
  const sections = {} as Record<SectionKey, CheckedSection>;
  for (const key of SECTION_KEYS) {
    const s = output.sections[key];
    const evidence: CheckedEvidence[] = s.evidence.map((e) => {
      const r = verifyQuote(e.quote, pages, e.page);
      const page = r.page ?? e.page;
      const ocr = ocrPages.has(page);
      total++;
      if (r.verified) good++;
      else bad.push({ section: key, quote: e.quote });
      if (ocr) ocrEvidence++;
      return { page, quote: e.quote, verified: r.verified, corrected: r.corrected, ocr };
    });
    sections[key] = {
      status: s.status,
      text_ko: s.status === "not_stated" && !s.text_ko.trim() ? "논문에 명시 없음" : s.text_ko,
      figures: s.figures,
      evidence,
      verification: verification(evidence, s.status),
    };
  }
  return { sections, ratio: total === 0 ? 1 : good / total, bad, ocrEvidence };
}

function parseOutput(text: string): { ok: true; value: ModelOutput } | { ok: false; problem: string } {
  const json = extractJson(text);
  if (json === null) return { ok: false, problem: "JSON 객체를 찾지 못했습니다." };
  const parsed = modelOutputSchema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  return { ok: false, problem: `${issue.path.join(".") || "(root)"}: ${issue.message}` };
}

const running = new Set<string>();

export type AnalyzeOptions = { provider?: AiProvider; signal?: AbortSignal };
export type AnalyzeResult = { analysisId: number; analysis: StoredAnalysis };

/**
 * Summarises a paper into the six sections. The text is cleaned of e-mail addresses, the author block and the
 * reference list, sent through the egress door, and every quotation in the answer is checked against the paper.
 * At most three model calls: one, plus a correction when the JSON is invalid or too many quotations are missing.
 */
export async function analyzePaper(paperId: string, opts: AnalyzeOptions = {}): Promise<AnalyzeResult> {
  const paper = getPaper(paperId);
  if (!paper) throw new AnalysisError("논문을 찾지 못했습니다.", "not-found");
  if (running.has(paperId)) throw new AnalysisError("이 논문은 이미 분석 중입니다.", "busy");
  running.add(paperId); // before any await, so two requests cannot both get past the check
  try {
    const provider = opts.provider ?? createProvider();
    if (paper.sensitive && !provider.local) {
      throw new AnalysisError(
        "미발표·민감 자료로 표시된 논문은 외부 AI로 보내지 않아 분석할 수 없습니다. (내 컴퓨터의 로컬 모델은 사용할 수 있습니다.)",
        "sensitive",
      );
    }
    const extraction = await readPages(paperId);
    if (!extraction || extraction.pages.every((p) => p.charCount === 0)) throw new AnalysisError("읽어 낸 글자가 없습니다.", "no-text");

    // Local models see the original text; only external services get the cleaned version.
    const cleaned = provider.local
      ? {
          pages: extraction.pages.map((p) => ({ page: p.page, text: p.text, ocr: p.source === "ocr" })),
          report: emptyReport(extraction.pages.reduce((n, p) => n + p.text.length, 0)),
        }
      : sanitizePages(extraction.pages);
    const categories = (getDb().prepare("SELECT name FROM categories ORDER BY name").all() as { name: string }[]).map((c) => c.name);
    const { messages: base, truncatedPages } = buildMessages({ pages: cleaned.pages, categories });

    const messages: ChatMessage[] = [...base];
    const notes: string[] = [];
    let best: { output: ModelOutput; checked: Checked } | null = null;
    let calls = 0;

    while (calls < MAX_CALLS) {
      const reply = await provider.chat({ messages, paperIds: [paperId], signal: opts.signal });
      calls++;
      const parsed = parseOutput(reply.text);
      if (!parsed.ok) {
        notes.push(`호출 ${calls}: 형식 오류 (${parsed.problem})`);
        messages.push(
          { role: "assistant", content: reply.text.slice(0, 4000) },
          { role: "user", content: feedbackInvalid(parsed.problem) },
        );
        continue;
      }
      const checked = checkEvidence(parsed.value, cleaned.pages);
      if (!best || checked.ratio > best.checked.ratio) best = { output: parsed.value, checked };
      if (checked.ratio >= QUOTE_RETRY_BELOW) break;
      notes.push(`호출 ${calls}: 인용문 ${Math.round(checked.ratio * 100)}%만 본문에서 확인됨`);
      messages.push({ role: "assistant", content: reply.text.slice(0, 12000) }, { role: "user", content: feedbackQuotes(checked.bad) });
    }
    if (!best) throw new AnalysisError(`모델이 올바른 형식으로 답하지 않았습니다. (${notes.at(-1) ?? "알 수 없음"})`, "invalid-output");

    const analysis: StoredAnalysis = {
      meta: best.output.meta,
      sections: best.checked.sections,
      report: {
        provider: provider.id,
        model: provider.model,
        promptVersion: PROMPT_VERSION,
        calls,
        verifiedRatio: Math.round(best.checked.ratio * 100) / 100,
        ocrEvidence: best.checked.ocrEvidence,
        truncatedPages,
        sanitize: cleaned.report,
        notes,
      },
    };
    const analysisId = saveAnalysis(paperId, analysis);
    applyAnalysisCategory(paperId, analysis.meta.category.choice);
    return { analysisId, analysis };
  } finally {
    running.delete(paperId);
  }
}

function emptyReport(chars: number) {
  return { emails: 0, phones: 0, orcids: 0, authorBlockRemoved: false, referencesCut: false, charsBefore: chars, charsAfter: chars };
}

function saveAnalysis(paperId: string, a: StoredAnalysis): number {
  const db = getDb();
  const now = nowIso();
  return db.transaction(() => {
    const id = Number(
      db
        .prepare("INSERT INTO analyses (paper_id, provider, model, prompt_version, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(paperId, a.report.provider, a.report.model, a.report.promptVersion, JSON.stringify(a), now).lastInsertRowid,
    );
    db.prepare("UPDATE papers SET title = ?, year = ?, language = ?, keywords = ?, updated_at = ? WHERE id = ?").run(
      a.meta.title,
      a.meta.year,
      a.meta.language,
      JSON.stringify(a.meta.keywords_en),
      now,
      paperId,
    );
    return id;
  })();
}

export type StoredAnalysisRow = {
  id: number;
  createdAt: string;
  provider: string;
  model: string;
  promptVersion: string;
  analysis: StoredAnalysis;
};

type AnalysisDbRow = { id: number; created_at: string; provider: string; model: string; prompt_version: string; result_json: string };

const toStoredRow = (r: AnalysisDbRow): StoredAnalysisRow => ({
  id: r.id,
  createdAt: r.created_at,
  provider: r.provider,
  model: r.model,
  promptVersion: r.prompt_version,
  analysis: JSON.parse(r.result_json) as StoredAnalysis,
});

export function listAnalyses(paperId: string): StoredAnalysisRow[] {
  return (getDb().prepare("SELECT * FROM analyses WHERE paper_id = ? ORDER BY id DESC").all(paperId) as AnalysisDbRow[]).map(toStoredRow);
}

/** Only the newest row is read and parsed; earlier analyses can be large and are not needed here. */
export function latestAnalysis(paperId: string): StoredAnalysisRow | null {
  const row = getDb().prepare("SELECT * FROM analyses WHERE paper_id = ? ORDER BY id DESC LIMIT 1").get(paperId) as AnalysisDbRow | undefined;
  return row ? toStoredRow(row) : null;
}

export { AiError };
