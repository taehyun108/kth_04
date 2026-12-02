import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { analyzePaper } from "@/lib/ai/analyze";
import { MockProvider, resetMockCalls, setMockResponder } from "@/lib/ai/mock";
import { closeAllDbs, getDb } from "@/lib/db";
import { EgressBlockedError } from "@/lib/egress";
import type { Extraction } from "@/lib/pdf/schema";
import { createCategory, setNote, setPaperCategory } from "@/lib/records";
import { savePaper } from "@/lib/storage/papers";
import { FutureError, generateFuture } from "@/lib/trends/generate";
import { relatedPapers, tokens } from "@/lib/trends/history";
import { fetchKeywordTrend, fetchTrends, TrendError, yearRange } from "@/lib/trends/openalex";

const pdf = (n: number) => Buffer.from(`%PDF-1.4\n% paper ${n}\n%%EOF\n`);
const text = "A reasonably long line of text that the mock model can quote from this paper";
const extraction = (name: string): Extraction => ({
  fileName: name, sensitive: false, pageCount: 1, totalMs: 1,
  pages: [{ page: 1, width: 612, height: 792, source: "text", text, charCount: text.length, script: "en", boxes: [], ms: 1 }],
});

let dir: string;
const fetchMock = vi.fn();

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const group = (years: [number, number][]) => ok({ group_by: years.map(([y, c]) => ({ key: String(y), count: c })) });
const works = () => ok({ results: [{ id: "https://openalex.org/W1", doi: "https://doi.org/10.1/x", display_name: "Top work", publication_year: 2025, cited_by_count: 42, primary_location: { source: { display_name: "J. Test" } } }] });

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "paper-lens-trends-"));
  process.env.PAPER_DATA_DIR = dir;
  process.env.AI_PROVIDER = "mock";
  delete process.env.OPENALEX_API_KEY;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  resetMockCalls();
  setMockResponder(null);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  setMockResponder(null);
  closeAllDbs();
  delete process.env.PAPER_DATA_DIR;
  delete process.env.AI_PROVIDER;
  delete process.env.OPENALEX_API_KEY;
  await rm(dir, { recursive: true, force: true });
});

describe("yearRange", () => {
  it("covers the last N calendar years including this one", () => {
    expect(yearRange(3, new Date("2026-12-01"))).toEqual({ from: 2024, to: 2026 });
    expect(yearRange(1, new Date("2026-01-01"))).toEqual({ from: 2026, to: 2026 });
  });
});

describe("OpenAlex client", () => {
  const noSleep = async () => {};

  it("builds a phrase search with the period, fills years with no hits with zero, and reads the top works", async () => {
    fetchMock.mockResolvedValueOnce(group([[2024, 10], [2026, 30]])).mockResolvedValueOnce(works());
    const r = await fetchKeywordTrend('human "robot" collaboration', 2024, 2026, { paperIds: [] }, noSleep);
    expect(r.perYear).toEqual([{ year: 2024, count: 10 }, { year: 2025, count: 0 }, { year: 2026, count: 30 }]);
    expect(r.total).toBe(40);
    expect(r.topWorks).toEqual([{ title: "Top work", year: 2025, citedBy: 42, url: "https://doi.org/10.1/x", venue: "J. Test" }]);
    const first = new URL(String(fetchMock.mock.calls[0][0]));
    expect(first.hostname).toBe("api.openalex.org");
    expect(first.searchParams.get("search")).toBe('"human robot collaboration"'); // inner quotes stripped, phrase quoted
    expect(first.searchParams.get("filter")).toBe("from_publication_date:2024-01-01,to_publication_date:2026-12-31");
    expect(first.searchParams.get("group_by")).toBe("publication_year");
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get("sort")).toBe("cited_by_count:desc");
  });

  it("sends the key in a header, never in the URL", async () => {
    process.env.OPENALEX_API_KEY = "secret-key-123";
    fetchMock.mockResolvedValueOnce(group([])).mockResolvedValueOnce(works());
    await fetchKeywordTrend("x y", 2025, 2026, { paperIds: [] }, noSleep);
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain("secret-key-123");
      expect((call[1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer secret-key-123" });
    }
  });

  it("retries a rate limit and gives a clear message when the budget is gone or the key is refused", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "0" } })).mockResolvedValueOnce(group([])).mockResolvedValueOnce(works());
    await expect(fetchKeywordTrend("a b", 2025, 2026, { paperIds: [] }, noSleep)).resolves.toBeTruthy();
    fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 429 }));
    await expect(fetchKeywordTrend("a b", 2025, 2026, { paperIds: [] }, noSleep)).rejects.toThrow(/한도/);
    fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 403 }));
    await expect(fetchKeywordTrend("a b", 2025, 2026, { paperIds: [] }, noSleep)).rejects.toThrow(/키/);
  });

  it("caches per keyword and period for a week, and refreshes on request", async () => {
    const respond = () => fetchMock.mockImplementation(async (u: unknown) => (String(u).includes("group_by") ? group([[2026, 5]]) : works()));
    respond();
    const now = new Date("2026-12-01T00:00:00Z");
    const a = await fetchTrends(["Soft Robots", "soft robots", "vision"], { years: 1, now, sleep: noSleep });
    expect(a.keywords.map((k) => k.keyword)).toEqual(["Soft Robots", "vision"]); // duplicates (any case) merged
    expect(a.fromCache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const b = await fetchTrends(["soft robots"], { years: 1, now, sleep: noSleep });
    expect(b.fromCache).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await fetchTrends(["soft robots"], { years: 1, now, force: true, sleep: noSleep });
    expect(fetchMock).toHaveBeenCalledTimes(6);
    await fetchTrends(["soft robots"], { years: 2, now, sleep: noSleep }); // a different period is a different entry
    expect(fetchMock).toHaveBeenCalledTimes(8);
    await expect(fetchTrends([], { years: 3 })).rejects.toBeInstanceOf(TrendError);
  });

  it("sends the two queries of a keyword together and at most two keywords at a time", async () => {
    let inFlight = 0;
    let peak = 0;
    fetchMock.mockImplementation(async (u: unknown) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return String(u).includes("group_by") ? group([[2026, 1]]) : works();
    });
    const r = await fetchTrends(["k1 x", "k2 x", "k3 x", "k4 x", "k5 x"], { years: 1, sleep: noSleep });
    expect(r.keywords.map((k) => k.keyword)).toEqual(["k1 x", "k2 x", "k3 x", "k4 x", "k5 x"]); // input order kept
    expect(peak).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(10);
  });

  it("limits to five keywords", async () => {
    fetchMock.mockImplementation(async (u: unknown) => (String(u).includes("group_by") ? group([]) : works()));
    const r = await fetchTrends(["a1x", "b2x", "c3x", "d4x", "e5x", "f6x", "g7x"], { years: 1, sleep: noSleep });
    expect(r.keywords).toHaveLength(5);
  });

  it("never queries OpenAlex for a sensitive paper's own keywords, but allows keywords the user typed", async () => {
    const { id } = await savePaper(pdf(1), { ...extraction("a.pdf"), sensitive: true });
    await expect(fetchTrends(["secret topic"], { years: 1, paperId: id, sleep: noSleep })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockImplementation(async (u: unknown) => (String(u).includes("group_by") ? group([]) : works()));
    await expect(fetchTrends(["typed by me"], { years: 1, paperId: id, manual: true, sleep: noSleep })).resolves.toBeTruthy();
  });
});

async function analysed(n: number, keywords: string[], opts: { category?: string; relevant?: boolean } = {}) {
  const { id } = await savePaper(pdf(n), extraction(`paper${n}.pdf`));
  setMockResponder(() =>
    JSON.stringify({
      meta: { title: `Paper ${n}`, year: 2025, language: "en", keywords_en: keywords, category: { choice: null, proposal: null } },
      sections: Object.fromEntries(["abstract", "intro", "method", "measure", "result", "future"].map((k) => [k, { status: "not_stated", text_ko: k === "abstract" ? `논문 ${n}의 초록` : "논문에 명시 없음", evidence: [], figures: [] }])),
    }),
  );
  await analyzePaper(id, { provider: new MockProvider("m") });
  setMockResponder(null);
  if (opts.category) setPaperCategory(id, createCategory(opts.category).id);
  if (opts.relevant) setNote(id, { relevant: true });
  return id;
}

describe("relatedPapers", () => {
  it("tokenises keywords without stop words or short fragments", () => {
    expect([...tokens(["Human-Robot Collaboration", "using the AI"])].sort()).toEqual(["collaboration", "human", "robot"]);
  });

  it("ranks by shared words, adds the same category, boosts relevant papers, and skips unrelated, unanalysed, sensitive and itself", async () => {
    const me = await analysed(1, ["human robot collaboration", "function allocation"], { category: "Robots" });
    const near = await analysed(2, ["human robot interaction"]);
    const sameCat = await analysed(3, ["tactile sensing"], { category: "Robots" });
    const relevant = await analysed(4, ["robot learning"], { relevant: true });
    const unrelated = await analysed(5, ["protein folding"]);
    const hidden = await analysed(6, ["human robot collaboration"]);
    getDb().prepare("UPDATE papers SET sensitive = 1 WHERE id = ?").run(hidden);
    const noAnalysis = (await savePaper(pdf(7), extraction("paper7.pdf"))).id;
    getDb().prepare("UPDATE papers SET keywords = ? WHERE id = ?").run(JSON.stringify(["human robot collaboration"]), noAnalysis);

    const ids = relatedPapers(me).map((r) => r.paperId);
    expect(ids).toContain(near);
    expect(ids).toContain(sameCat);
    expect(ids).toContain(relevant);
    for (const excluded of [me, unrelated, hidden, noAnalysis]) expect(ids).not.toContain(excluded);
    const byId = Object.fromEntries(relatedPapers(me).map((r) => [r.paperId, r]));
    expect(byId[relevant].relevant).toBe(true);
    expect(byId[sameCat].category).toBe("Robots");
    expect(byId[near].sharedKeywords).toEqual(["human robot interaction"]);
    expect(relatedPapers(me, { limit: 1 })).toHaveLength(1);
  });
});

describe("generateFuture", () => {
  const noSleep = async () => {};
  const trendFetch = () => fetchMock.mockImplementation(async (u: unknown) => (String(u).includes("group_by") ? group([[2026, 7]]) : works()));

  it("needs an analysis first", async () => {
    const { id } = await savePaper(pdf(1), extraction("a.pdf"));
    await expect(generateFuture(id, { provider: new MockProvider("m") })).rejects.toMatchObject({ code: "analysis-required" });
    await expect(generateFuture("0".repeat(24))).rejects.toMatchObject({ code: "not-found" });
  });

  it("assembles four parts: stated limits and counts from code, suggestions from the model, links to earlier papers", async () => {
    trendFetch();
    const past = await analysed(2, ["human robot interaction"], { category: "Robots", relevant: true });
    const me = await analysed(1, ["human robot collaboration"], { category: "Robots" });
    let sent: ChatInput | undefined;
    type ChatInput = { messages: { role: string; content: string }[]; paperIds: string[] };
    const provider = new MockProvider("m");
    const real = provider.chat.bind(provider);
    provider.chat = async (req) => ((sent = req as ChatInput), real(req));
    setMockResponder(null);

    const { report } = await generateFuture(me, { provider, years: 1, sleep: noSleep });
    expect(report.stated.status).toBe("not_stated");
    expect(report.trends?.keywords[0]).toMatchObject({ keyword: "human robot collaboration", total: 7 });
    expect(report.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(report.history.related.map((r) => r.paperId)).toEqual([past]);
    expect(report.history.suggestion).toContain("Paper 2");
    expect(report.history.usedPapers).toBe(1);

    // what the model saw: summaries and keywords of the earlier paper, the trend numbers, no full text
    const user = JSON.parse(sent!.messages.find((m) => m.role === "user")!.content);
    expect(user.related[0]).toMatchObject({ title: "Paper 2", relevant: true });
    expect(user.related[0].abstract_ko).toContain("논문 2의 초록");
    expect(user.trends.keywords[0].total).toBe(7);
    expect(sent!.messages.map((m) => m.content).join()).not.toContain(text);
    expect(sent!.paperIds).toEqual([me, past]);
  });

  it("keeps going when the trend service fails, and says so", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    const me = await analysed(1, ["human robot collaboration"]);
    const { report } = await generateFuture(me, { provider: new MockProvider("m"), sleep: noSleep });
    expect(report.trends).toBeNull();
    expect(report.trendsError).toContain("HTTP 500");
    expect(report.suggestions.length).toBeGreaterThan(0);
  });

  it("uses keywords the user typed instead of the paper's", async () => {
    trendFetch();
    const me = await analysed(1, ["paper keyword"]);
    const { report } = await generateFuture(me, { provider: new MockProvider("m"), keywords: ["typed one", "typed two"], sleep: noSleep });
    expect(report.trends?.keywords.map((k) => k.keyword)).toEqual(["typed one", "typed two"]);
  });

  it("asks once more when the answer is malformed and fails clearly if it stays malformed", async () => {
    trendFetch();
    const me = await analysed(1, ["human robot collaboration"]);
    let n = 0;
    setMockResponder((m) => (++n === 1 ? "not json" : (m[0].content.includes("향후 연구 방향 제안") ? JSON.stringify({ suggestions: [{ title: "t", rationale: "r", basis: ["stated"] }], history: { themes: [], suggestion: "s" } }) : "")));
    const ok = await generateFuture(me, { provider: new MockProvider("m"), sleep: noSleep });
    expect(ok.report.notes.some((x) => x.includes("형식 오류"))).toBe(true);
    setMockResponder(() => "never json");
    await expect(generateFuture(me, { provider: new MockProvider("m"), sleep: noSleep })).rejects.toMatchObject({ code: "invalid-output" });
  });

  it("refuses a sensitive paper before querying anything", async () => {
    const me = await analysed(1, ["human robot collaboration"]);
    getDb().prepare("UPDATE papers SET sensitive = 1 WHERE id = ?").run(me);
    await expect(generateFuture(me, { provider: new MockProvider("m"), keywords: ["typed"], sleep: noSleep })).rejects.toBeInstanceOf(EgressBlockedError);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FutureError).toBeDefined();
  });

  it("allows only one report at a time per paper", async () => {
    trendFetch();
    const me = await analysed(1, ["human robot collaboration"]);
    const first = generateFuture(me, { provider: new MockProvider("m"), sleep: noSleep });
    await expect(generateFuture(me, { provider: new MockProvider("m"), sleep: noSleep })).rejects.toMatchObject({ code: "busy" });
    await first;
  });
});

describe("embedding similarity (optional)", () => {
  const stub = (calls: { texts: string[]; ids: string[] }[]) => ({
    model: "embed-x",
    local: false,
    async embed(texts: string[], ids: string[]) {
      calls.push({ texts, ids });
      return texts.map((t) => (t.includes("Paper 1") || t.includes("Paper 2") ? [1, 0] : [0, 1]));
    },
  });

  it("is off without an embedder, and finds a related paper that shares no keyword when one is given", async () => {
    const me = await analysed(1, ["alpha topic"]);
    const close = await analysed(2, ["zzz unrelated words"]);
    const far = await analysed(3, ["qqq other words"]);
    expect(relatedPapers(me).map((r) => r.paperId)).toEqual([]);
    const { similarityMap } = await import("@/lib/trends/embeddings");
    expect(await similarityMap(me, { embedder: null })).toBeNull();
    const calls: { texts: string[]; ids: string[] }[] = [];
    const sim = (await similarityMap(me, { embedder: stub(calls) }))!;
    expect(sim.get(close)).toBeCloseTo(1);
    expect(sim.get(far)).toBeCloseTo(0);
    expect(relatedPapers(me, { similarity: sim }).map((r) => r.paperId)).toEqual([close]);
    // vectors are cached: asking again sends nothing
    await similarityMap(me, { embedder: stub(calls) });
    expect(calls).toHaveLength(1);
  });

  it("never embeds a sensitive paper, and returns nothing for one", async () => {
    const me = await analysed(1, ["alpha topic"]);
    const hidden = await analysed(2, ["beta"]);
    getDb().prepare("UPDATE papers SET sensitive = 1 WHERE id = ?").run(hidden);
    const calls: { texts: string[]; ids: string[] }[] = [];
    const { similarityMap } = await import("@/lib/trends/embeddings");
    await similarityMap(me, { embedder: stub(calls) });
    expect(calls.flatMap((c) => c.ids)).not.toContain(hidden);
    expect(await similarityMap(hidden, { embedder: stub(calls) })).toBeNull();
  });

  it("feeds generateFuture, and a failing embedder only adds a note", async () => {
    trendFetchOk();
    const me = await analysed(1, ["alpha topic"]);
    const close = await analysed(2, ["zzz unrelated words"]);
    const ok = await generateFuture(me, { provider: new MockProvider("m"), embedder: stub([]), sleep: async () => {} });
    expect(ok.report.history.related.map((r) => r.paperId)).toEqual([close]);
    const bad = { model: "x", local: false, embed: async () => { throw new Error("down"); } };
    const r = await generateFuture(me, { provider: new MockProvider("m"), embedder: bad, sleep: async () => {} });
    expect(r.report.history.related).toEqual([]);
    expect(r.report.notes.some((n) => n.includes("유사도"))).toBe(true);
  });
});

function trendFetchOk() {
  fetchMock.mockImplementation(async (u: unknown) => (String(u).includes("group_by") ? group([[2026, 7]]) : works()));
}
