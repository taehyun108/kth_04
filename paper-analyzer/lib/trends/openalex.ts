import { allSettledOrThrow, mapLimit } from "@/lib/async";
import { getDb, nowIso } from "@/lib/db";
import { egressFetch, openAlexBase } from "@/lib/egress";
import type { TrendKeyword, TrendResult } from "./future";

export class TrendError extends Error {}

const CACHE_MS = 7 * 24 * 3600 * 1000;
const RETRY_MS = [1000, 3000, 8000];
const KEYWORD_CONCURRENCY = 2;

export function yearRange(years: number, now: Date = new Date()): { from: number; to: number } {
  const to = now.getUTCFullYear();
  return { from: to - Math.max(1, years) + 1, to };
}

const cleanKeyword = (k: string) => k.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

type Ctx = { paperIds: string[] };
type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path: string, params: Record<string, string>, ctx: Ctx, sleep: Sleep): Promise<unknown> {
  const url = new URL(path, openAlexBase().replace(/\/?$/, "/"));
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "paper-lens/0.1" };
  // The key goes in a header, never in the URL, so it cannot end up in a log or a history.
  if (process.env.OPENALEX_API_KEY) headers.Authorization = `Bearer ${process.env.OPENALEX_API_KEY}`;

  for (let attempt = 0; ; attempt++) {
    const res = await egressFetch({ kind: "trends", paperIds: ctx.paperIds }, url, { headers });
    if (res.ok) return res.json();
    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < RETRY_MS.length) {
      const wait = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, 20000) : RETRY_MS[attempt]);
      continue;
    }
    if (res.status === 403) throw new TrendError("OpenAlex가 키를 거부했습니다. 가입 후 이메일 인증을 했는지, 키가 맞는지 확인해 주세요.");
    if (res.status === 429) throw new TrendError("OpenAlex 하루 사용 한도를 넘었습니다. 내일 다시 시도하거나 무료 키를 설정해 주세요.");
    throw new TrendError(`OpenAlex 조회에 실패했습니다 (HTTP ${res.status}).`);
  }
}

type GroupBy = { group_by?: { key: string; count: number }[] };
type Works = { results?: { id?: string; doi?: string | null; display_name?: string; title?: string; publication_year?: number | null; cited_by_count?: number; primary_location?: { source?: { display_name?: string } | null } | null }[] };

/** Publication counts per year and the most cited works for one keyword (an exact phrase search). */
export async function fetchKeywordTrend(keyword: string, from: number, to: number, ctx: Ctx, sleep: Sleep = realSleep): Promise<TrendKeyword> {
  const phrase = `"${cleanKeyword(keyword)}"`;
  const filter = `from_publication_date:${from}-01-01,to_publication_date:${to}-12-31`;

  // The yearly counts and the most cited works are independent, so both requests go out together.
  const [counts, works] = (await allSettledOrThrow([
    get("works", { search: phrase, filter, group_by: "publication_year" }, ctx, sleep),
    get("works", { search: phrase, filter, sort: "cited_by_count:desc", per_page: "5", select: "id,doi,display_name,publication_year,cited_by_count,primary_location" }, ctx, sleep),
  ])) as [GroupBy, Works];
  const byYear = new Map((counts.group_by ?? []).map((g) => [Number(g.key), g.count]));
  const perYear = Array.from({ length: to - from + 1 }, (_, i) => ({ year: from + i, count: byYear.get(from + i) ?? 0 }));
  const topWorks = (works.results ?? []).slice(0, 5).map((w) => ({
    title: w.display_name ?? w.title ?? "(제목 없음)",
    year: w.publication_year ?? null,
    citedBy: w.cited_by_count ?? 0,
    url: w.doi || w.id || "",
    venue: w.primary_location?.source?.display_name ?? null,
  }));
  return { keyword: cleanKeyword(keyword), perYear, total: perYear.reduce((s, y) => s + y.count, 0), topWorks };
}

type CacheRow = { result_json: string; fetched_at: string };

/**
 * Trend data for up to five keywords. Results are cached for a week per keyword and period, so re-opening a paper
 * does not spend the daily OpenAlex budget again. When `manual` is true the keywords were typed by the user, so a
 * sensitive paper may use them; otherwise they come from the paper and the egress door refuses sensitive ones.
 */
export async function fetchTrends(
  keywords: string[],
  opts: { years: number; paperId?: string | null; manual?: boolean; force?: boolean; now?: Date; sleep?: Sleep },
): Promise<TrendResult> {
  const { from, to } = yearRange(opts.years, opts.now);
  const seen = new Set<string>();
  const list = keywords
    .map(cleanKeyword)
    .filter((k) => k && !seen.has(k.toLowerCase()) && !!seen.add(k.toLowerCase()))
    .slice(0, 5);
  if (list.length === 0) throw new TrendError("조회할 키워드가 없습니다.");
  const ctx: Ctx = { paperIds: opts.manual || !opts.paperId ? [] : [opts.paperId] };
  const db = getDb();
  const now = (opts.now ?? new Date()).getTime();

  let allCached = true;
  // Two keywords at a time (four requests in flight at most), well under OpenAlex's per-second limit; results keep the input order.
  const out = await mapLimit(list, KEYWORD_CONCURRENCY, async (kw): Promise<TrendKeyword> => {
    const key = kw.toLowerCase();
    const hit = db.prepare("SELECT result_json, fetched_at FROM trend_cache WHERE query = ? AND from_year = ? AND to_year = ?").get(key, from, to) as CacheRow | undefined;
    if (hit && !opts.force && now - Date.parse(hit.fetched_at) < CACHE_MS) return JSON.parse(hit.result_json) as TrendKeyword;
    allCached = false;
    const fresh = await fetchKeywordTrend(kw, from, to, ctx, opts.sleep);
    db.prepare("INSERT INTO trend_cache (query, from_year, to_year, result_json, fetched_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(query, from_year, to_year) DO UPDATE SET result_json = excluded.result_json, fetched_at = excluded.fetched_at").run(
      key,
      from,
      to,
      JSON.stringify(fresh),
      nowIso(),
    );
    return fresh;
  });
  return { fromYear: from, toYear: to, keywords: out, fetchedAt: nowIso(), source: "openalex", fromCache: allCached };
}
