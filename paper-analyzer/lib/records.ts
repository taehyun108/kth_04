import { getDb, nowIso } from "@/lib/db";
import { getPaper, rowToMeta } from "@/lib/storage/papers";

export class RecordError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

export type Category = { id: number; name: string; count: number };

export function listCategories(): Category[] {
  return getDb()
    .prepare("SELECT c.id, c.name, (SELECT COUNT(*) FROM papers p WHERE p.category_id = c.id) AS count FROM categories c ORDER BY c.name COLLATE NOCASE")
    .all() as Category[];
}

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();

export function createCategory(name: string): Category {
  const n = cleanName(name);
  if (n.length < 1 || n.length > 40) throw new RecordError("카테고리 이름은 1~40자로 입력해 주세요.");
  const existing = getDb().prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(n) as { id: number } | undefined;
  if (existing) return listCategories().find((c) => c.id === existing.id)!;
  const id = Number(getDb().prepare("INSERT INTO categories (name, created_at) VALUES (?, ?)").run(n, nowIso()).lastInsertRowid);
  return listCategories().find((c) => c.id === id)!;
}

export function renameCategory(id: number, name: string): Category {
  const n = cleanName(name);
  if (n.length < 1 || n.length > 40) throw new RecordError("카테고리 이름은 1~40자로 입력해 주세요.");
  const clash = getDb().prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id <> ?").get(n, id);
  if (clash) throw new RecordError("같은 이름의 카테고리가 이미 있습니다.", 409);
  if (getDb().prepare("UPDATE categories SET name = ? WHERE id = ?").run(n, id).changes === 0) throw new RecordError("카테고리를 찾지 못했습니다.", 404);
  return listCategories().find((c) => c.id === id)!;
}

/** Papers in the deleted category become uncategorised (ON DELETE SET NULL). */
export function deleteCategory(id: number): boolean {
  return getDb().prepare("DELETE FROM categories WHERE id = ?").run(id).changes > 0;
}

export function setPaperCategory(paperId: string, categoryId: number | null): void {
  if (!getPaper(paperId)) throw new RecordError("논문을 찾지 못했습니다.", 404);
  if (categoryId !== null && !getDb().prepare("SELECT 1 FROM categories WHERE id = ?").get(categoryId)) throw new RecordError("카테고리를 찾지 못했습니다.", 404);
  getDb().prepare("UPDATE papers SET category_id = ?, updated_at = ? WHERE id = ?").run(categoryId, nowIso(), paperId);
}

/** Uses the category the model picked from the list, if the paper has none yet. Returns true when it set one. */
export function applyAnalysisCategory(paperId: string, choice: string | null): boolean {
  if (!choice) return false;
  const row = getDb().prepare("SELECT category_id FROM papers WHERE id = ?").get(paperId) as { category_id: number | null } | undefined;
  if (!row || row.category_id !== null) return false;
  const cat = getDb().prepare("SELECT id FROM categories WHERE name = ? COLLATE NOCASE").get(cleanName(choice)) as { id: number } | undefined;
  if (!cat) return false;
  setPaperCategory(paperId, cat.id);
  return true;
}

export type Note = { relevant: boolean; memo: string };

export function getNote(paperId: string): Note {
  const row = getDb().prepare("SELECT relevant, memo FROM notes WHERE paper_id = ?").get(paperId) as { relevant: number; memo: string } | undefined;
  return { relevant: row?.relevant === 1, memo: row?.memo ?? "" };
}

export function setNote(paperId: string, patch: Partial<Note>): Note {
  if (!getPaper(paperId)) throw new RecordError("논문을 찾지 못했습니다.", 404);
  // A field that is missing (or undefined, as when the API passes only one of them) keeps its stored value.
  const current = getNote(paperId);
  const next = { relevant: patch.relevant ?? current.relevant, memo: patch.memo ?? current.memo };
  if (next.memo.length > 5000) throw new RecordError("메모는 5000자까지 쓸 수 있습니다.");
  getDb()
    .prepare("INSERT INTO notes (paper_id, relevant, memo, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(paper_id) DO UPDATE SET relevant = excluded.relevant, memo = excluded.memo, updated_at = excluded.updated_at")
    .run(paperId, next.relevant ? 1 : 0, next.memo, nowIso());
  return next;
}

export function setSensitive(paperId: string, sensitive: boolean): void {
  if (getDb().prepare("UPDATE papers SET sensitive = ?, updated_at = ? WHERE id = ?").run(sensitive ? 1 : 0, nowIso(), paperId).changes === 0) {
    throw new RecordError("논문을 찾지 못했습니다.", 404);
  }
}

export type RecordRow = ReturnType<typeof rowToMeta> & { categoryName: string | null; relevant: boolean; memo: string; analyzed: boolean };

export type RecordQuery = { q?: string; categoryId?: number | "none"; relevantOnly?: boolean };

/**
 * The records list: every paper with its category, relevance mark and memo. The search text is looked for in the
 * title, file name, keywords, memo and in the text of every stored analysis.
 */
export function listRecords(query: RecordQuery = {}): RecordRow[] {
  const where: string[] = [];
  const args: (string | number)[] = [];
  const q = query.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    where.push(
      `(p.title LIKE ? ESCAPE '\\' OR p.file_name LIKE ? ESCAPE '\\' OR p.keywords LIKE ? ESCAPE '\\' OR n.memo LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM analyses a WHERE a.paper_id = p.id AND a.result_json LIKE ? ESCAPE '\\'))`,
    );
    args.push(like, like, like, like, like);
  }
  if (query.categoryId === "none") where.push("p.category_id IS NULL");
  else if (typeof query.categoryId === "number") {
    where.push("p.category_id = ?");
    args.push(query.categoryId);
  }
  if (query.relevantOnly) where.push("n.relevant = 1");

  const rows = getDb()
    .prepare(
      `SELECT p.*, c.name AS category_name, COALESCE(n.relevant, 0) AS relevant, COALESCE(n.memo, '') AS memo,
         EXISTS (SELECT 1 FROM analyses a WHERE a.paper_id = p.id) AS analyzed
       FROM papers p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN notes n ON n.paper_id = p.id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY p.updated_at DESC, p.id`,
    )
    .all(...args) as (Parameters<typeof rowToMeta>[0] & { category_name: string | null; relevant: number; memo: string; analyzed: number })[];
  return rows.map((r) => ({ ...rowToMeta(r), categoryName: r.category_name, relevant: r.relevant === 1, memo: r.memo, analyzed: r.analyzed === 1 }));
}
