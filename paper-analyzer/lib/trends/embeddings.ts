import { createHash } from "node:crypto";
import { cosine, createEmbedder, type Embedder } from "@/lib/ai/embed";
import { getDb, nowIso } from "@/lib/db";

type Row = { id: string; title: string | null; keywords: string; result_json: string };

/** What gets embedded: title, keywords and the abstract summary. Never the full text. */
const textOf = (r: Row) => `${r.title ?? ""}\n${(JSON.parse(r.keywords) as string[]).join(", ")}\n${(JSON.parse(r.result_json) as { sections: { abstract: { text_ko: string } } }).sections.abstract.text_ko}`.slice(0, 2000);

/**
 * Cosine similarity between a paper and the other analysed, non-sensitive papers (id -> 0..1).
 * Returns null when embeddings are off, or when the paper itself is sensitive. Vectors are cached per text.
 */
export async function similarityMap(paperId: string, opts: { embedder?: Embedder | null } = {}): Promise<Map<string, number> | null> {
  const embedder = opts.embedder === undefined ? createEmbedder() : opts.embedder;
  if (!embedder) return null;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT p.id, p.title, p.keywords, a.result_json FROM papers p
       JOIN analyses a ON a.id = (SELECT MAX(id) FROM analyses WHERE paper_id = p.id)
       WHERE p.sensitive = 0`,
    )
    .all() as Row[];
  if (!rows.some((r) => r.id === paperId)) return null;

  const vectors = new Map<string, number[]>();
  const missing: { row: Row; text: string; sha: string }[] = [];
  for (const r of rows) {
    const text = textOf(r);
    const sha = createHash("sha256").update(text).digest("hex");
    const hit = db.prepare("SELECT model, text_sha256, vector_json FROM paper_embeddings WHERE paper_id = ?").get(r.id) as { model: string; text_sha256: string; vector_json: string } | undefined;
    if (hit && hit.model === embedder.model && hit.text_sha256 === sha) vectors.set(r.id, JSON.parse(hit.vector_json) as number[]);
    else missing.push({ row: r, text, sha });
  }
  for (let i = 0; i < missing.length; i += 16) {
    const batch = missing.slice(i, i + 16);
    const out = await embedder.embed(batch.map((m) => m.text), batch.map((m) => m.row.id));
    batch.forEach((m, j) => {
      vectors.set(m.row.id, out[j]);
      db.prepare("INSERT INTO paper_embeddings (paper_id, model, text_sha256, vector_json, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(paper_id) DO UPDATE SET model = excluded.model, text_sha256 = excluded.text_sha256, vector_json = excluded.vector_json, created_at = excluded.created_at").run(m.row.id, embedder.model, m.sha, JSON.stringify(out[j]), nowIso());
    });
  }
  const mine = vectors.get(paperId)!;
  const out = new Map<string, number>();
  for (const [id, v] of vectors) if (id !== paperId) out.set(id, Math.max(0, cosine(mine, v)));
  return out;
}
