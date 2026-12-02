import { getDb } from "@/lib/db";
import { listCategories } from "@/lib/records";
import type { RelatedPaper } from "./future";

const STOP = new Set(["and", "the", "for", "with", "based", "using", "via", "from", "into", "toward", "towards", "study", "analysis", "approach", "method", "methods", "model", "models"]);

export function tokens(keywords: string[]): Set<string> {
  const out = new Set<string>();
  for (const k of keywords) for (const t of k.toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (t.length >= 3 && !STOP.has(t)) out.add(t);
  return out;
}

type Row = { id: string; title: string | null; file_name: string; keywords: string; category_id: number | null; category_name: string | null; relevant: number };

/**
 * Earlier analysed papers that relate to this one: shared keyword words, same category, and a boost for papers the
 * user marked "relevant to my research". Sensitive papers are never returned, so they can never be sent anywhere.
 * `similarity` (optional) adds an embedding-based score per paper id.
 */
export function relatedPapers(paperId: string, opts: { limit?: number; similarity?: Map<string, number> } = {}): RelatedPaper[] {
  const db = getDb();
  const me = db.prepare("SELECT keywords, category_id FROM papers WHERE id = ?").get(paperId) as { keywords: string; category_id: number | null } | undefined;
  if (!me) return [];
  const mine = tokens(JSON.parse(me.keywords) as string[]);

  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.file_name, p.keywords, p.category_id, c.name AS category_name, COALESCE(n.relevant, 0) AS relevant
       FROM papers p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN notes n ON n.paper_id = p.id
       WHERE p.id <> ? AND p.sensitive = 0 AND EXISTS (SELECT 1 FROM analyses a WHERE a.paper_id = p.id)`,
    )
    .all(paperId) as Row[];

  const paths = new Map(listCategories().map((c) => [c.id, c.path]));
  const out: RelatedPaper[] = [];
  for (const r of rows) {
    const kws = JSON.parse(r.keywords) as string[];
    const theirs = tokens(kws);
    const shared = [...mine].filter((t) => theirs.has(t));
    const union = new Set([...mine, ...theirs]).size || 1;
    const sameCategory = me.category_id !== null && r.category_id === me.category_id;
    const sim = opts.similarity?.get(r.id) ?? 0;
    let score = shared.length / union + (sameCategory ? 0.5 : 0) + sim;
    if (shared.length === 0 && !sameCategory && sim <= 0.3) continue;
    if (r.relevant === 1) score *= 1.5;
    out.push({
      paperId: r.id,
      title: r.title ?? r.file_name,
      category: r.category_id === null ? null : (paths.get(r.category_id) ?? r.category_name),
      sharedKeywords: kws.filter((k) => [...tokens([k])].some((t) => mine.has(t))),
      relevant: r.relevant === 1,
      score: Math.round(score * 1000) / 1000,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title)).slice(0, opts.limit ?? 5);
}
