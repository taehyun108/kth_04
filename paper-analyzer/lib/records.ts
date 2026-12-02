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

export type Category = {
  id: number;
  /** This level's own name, e.g. "삼원계". */
  name: string;
  parentId: number | null;
  /** The whole route, e.g. "배터리 › 양극재 › 삼원계". */
  path: string;
  /** 0 for a top-level category. */
  depth: number;
  /** Papers filed directly here. */
  count: number;
  /** Papers filed here or anywhere below. */
  total: number;
};

export const CATEGORY_SEPARATOR = " › ";
export const MAX_CATEGORY_DEPTH = 4; // levels, e.g. battery > cathode > NCM > single crystal

type CatRow = { id: number; name: string; parent_id: number | null; count: number };

/** Every category in tree order (parents before their children, siblings by name), with its route and counts. */
export function listCategories(): Category[] {
  // One pass over the papers for all counts (a count per category would scan the papers once for each of them).
  const rows = getDb()
    .prepare("SELECT c.id, c.name, c.parent_id, COALESCE(n.count, 0) AS count FROM categories c LEFT JOIN (SELECT category_id, COUNT(*) AS count FROM papers WHERE category_id IS NOT NULL GROUP BY category_id) n ON n.category_id = c.id")
    .all() as CatRow[];
  const kids = new Map<number | null, CatRow[]>();
  for (const r of rows) kids.set(r.parent_id, [...(kids.get(r.parent_id) ?? []), r]);
  for (const list of kids.values()) list.sort((x, y) => x.name.localeCompare(y.name, "ko"));
  const out: Category[] = [];
  const walk = (parent: number | null, depth: number, prefix: string): number => {
    let sum = 0;
    for (const r of kids.get(parent) ?? []) {
      const path = prefix ? `${prefix}${CATEGORY_SEPARATOR}${r.name}` : r.name;
      const at = out.push({ id: r.id, name: r.name, parentId: r.parent_id, path, depth, count: r.count, total: 0 }) - 1;
      const below = walk(r.id, depth + 1, path);
      out[at].total = r.count + below;
      sum += r.count + below;
    }
    return sum;
  };
  walk(null, 0, "");
  return out;
}

const cleanName = (name: string) => name.replace(/\s+/g, " ").trim();

/** "배터리 > 양극재 > 삼원계" (or with ›) into its levels. A slash is part of a name, not a separator. */
export function splitCategoryPath(input: string): string[] {
  return input.split(/[>›]/).map(cleanName).filter(Boolean);
}

function checkName(n: string) {
  if (n.length < 1 || n.length > 40) throw new RecordError("카테고리 이름은 1~40자로 입력해 주세요.");
}

const getCategory = (id: number) => listCategories().find((c) => c.id === id);

function depthOf(id: number | null): number {
  let d = 0;
  for (let cur = id; cur !== null; d++) {
    const row = getDb().prepare("SELECT parent_id FROM categories WHERE id = ?").get(cur) as { parent_id: number | null } | undefined;
    if (!row) throw new RecordError("상위 카테고리를 찾지 못했습니다.", 404);
    cur = row.parent_id;
  }
  return d; // number of levels above a new child
}

function findSibling(parentId: number | null, name: string, exceptId?: number): number | undefined {
  const row = getDb()
    .prepare("SELECT id FROM categories WHERE COALESCE(parent_id, 0) = COALESCE(?, 0) AND name = ? COLLATE NOCASE AND id <> ?")
    .get(parentId, name, exceptId ?? -1) as { id: number } | undefined;
  return row?.id;
}

/**
 * Creates a category under `parentId` (a top-level one when null). The name may be a whole route
 * ("배터리 > 양극재 > 삼원계"): missing levels are created, existing ones reused.
 */
export function createCategory(input: string, parentId: number | null = null): Category {
  const parts = splitCategoryPath(input);
  if (parts.length === 0) throw new RecordError("카테고리 이름을 입력해 주세요.");
  parts.forEach(checkName);
  if (depthOf(parentId) + parts.length > MAX_CATEGORY_DEPTH) throw new RecordError(`카테고리는 ${MAX_CATEGORY_DEPTH}단계까지 만들 수 있습니다.`);
  let parent = parentId;
  for (const part of parts) {
    parent =
      findSibling(parent, part) ??
      Number(getDb().prepare("INSERT INTO categories (name, parent_id, created_at) VALUES (?, ?, ?)").run(part, parent, nowIso()).lastInsertRowid);
  }
  return getCategory(parent!)!;
}

export function renameCategory(id: number, name: string): Category {
  const n = cleanName(name);
  checkName(n);
  const row = getDb().prepare("SELECT parent_id FROM categories WHERE id = ?").get(id) as { parent_id: number | null } | undefined;
  if (!row) throw new RecordError("카테고리를 찾지 못했습니다.", 404);
  if (findSibling(row.parent_id, n, id) !== undefined) throw new RecordError("같은 위치에 같은 이름의 카테고리가 이미 있습니다.", 409);
  getDb().prepare("UPDATE categories SET name = ? WHERE id = ?").run(n, id);
  return getCategory(id)!;
}

/** The category and everything below it. */
export function descendantIds(id: number): number[] {
  return (
    getDb()
      .prepare("WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id) SELECT id FROM sub")
      .all(id) as { id: number }[]
  ).map((r) => r.id);
}

/** Moves a category (with everything below it) under another one, or to the top level when `parentId` is null. */
export function moveCategory(id: number, parentId: number | null): Category {
  const me = getCategory(id);
  if (!me) throw new RecordError("카테고리를 찾지 못했습니다.", 404);
  if (parentId !== null && descendantIds(id).includes(parentId)) throw new RecordError("자기 자신이나 그 하위로는 옮길 수 없습니다.");
  const height = Math.max(...listCategories().filter((c) => descendantIds(id).includes(c.id)).map((c) => c.depth - me.depth)) + 1;
  if (depthOf(parentId) + height > MAX_CATEGORY_DEPTH) throw new RecordError(`카테고리는 ${MAX_CATEGORY_DEPTH}단계까지 만들 수 있습니다.`);
  if (findSibling(parentId, me.name, id) !== undefined) throw new RecordError("옮길 위치에 같은 이름의 카테고리가 이미 있습니다.", 409);
  getDb().prepare("UPDATE categories SET parent_id = ? WHERE id = ?").run(parentId, id);
  return getCategory(id)!;
}

/** Papers in the deleted category become uncategorised. A category that still has sub-categories is not deleted. */
export function deleteCategory(id: number): boolean {
  if (getDb().prepare("SELECT 1 FROM categories WHERE parent_id = ?").get(id)) {
    throw new RecordError("하위 카테고리가 있어 지울 수 없습니다. 하위 카테고리를 먼저 옮기거나 지워 주세요.", 409);
  }
  return getDb().prepare("DELETE FROM categories WHERE id = ?").run(id).changes > 0;
}

export function setPaperCategory(paperId: string, categoryId: number | null): void {
  if (!getPaper(paperId)) throw new RecordError("논문을 찾지 못했습니다.", 404);
  if (categoryId !== null && !getDb().prepare("SELECT 1 FROM categories WHERE id = ?").get(categoryId)) throw new RecordError("카테고리를 찾지 못했습니다.", 404);
  getDb().prepare("UPDATE papers SET category_id = ?, updated_at = ? WHERE id = ?").run(categoryId, nowIso(), paperId);
}

/**
 * Uses the category the model picked from the list (a route like "배터리 › 양극재"), if the paper has none yet.
 * A bare name is accepted when exactly one category has it. Returns true when it set one.
 */
export function applyAnalysisCategory(paperId: string, choice: string | null): boolean {
  if (!choice) return false;
  const row = getDb().prepare("SELECT category_id FROM papers WHERE id = ?").get(paperId) as { category_id: number | null } | undefined;
  if (!row || row.category_id !== null) return false;
  const want = splitCategoryPath(choice).join(CATEGORY_SEPARATOR).toLowerCase();
  const all = listCategories();
  const byPath = all.find((c) => c.path.toLowerCase() === want);
  const byName = all.filter((c) => c.name.toLowerCase() === want);
  const cat = byPath ?? (byName.length === 1 ? byName[0] : undefined);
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

/** What the left pane needs of each paper, and nothing more. */
export type SidebarPaper = { id: string; title: string; categoryId: number | null; relevant: boolean; pageCount: number; year: number | null };

export function listSidebarPapers(): SidebarPaper[] {
  const rows = getDb()
    .prepare(
      `SELECT p.id, COALESCE(p.title, p.file_name) AS title, p.category_id, COALESCE(n.relevant, 0) AS relevant, p.page_count, p.year
       FROM papers p LEFT JOIN notes n ON n.paper_id = p.id ORDER BY p.updated_at DESC, p.id`,
    )
    .all() as { id: string; title: string; category_id: number | null; relevant: number; page_count: number; year: number | null }[];
  return rows.map((r) => ({ id: r.id, title: r.title, categoryId: r.category_id, relevant: r.relevant === 1, pageCount: r.page_count, year: r.year }));
}

export function countPapers(): number {
  return (getDb().prepare("SELECT COUNT(*) AS n FROM papers").get() as { n: number }).n;
}

export type RecordRow = ReturnType<typeof rowToMeta> & { categoryName: string | null; categoryPath: string | null; relevant: boolean; memo: string; analyzed: boolean };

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
    // A category includes the papers filed in any category below it.
    const ids = descendantIds(query.categoryId);
    where.push(`p.category_id IN (${ids.map(() => "?").join(",")})`);
    args.push(...ids);
  }
  if (query.relevantOnly) where.push("n.relevant = 1");

  const rows = getDb()
    .prepare(
      `SELECT p.*, c.name AS category_name, COALESCE(n.relevant, 0) AS relevant, COALESCE(n.memo, '') AS memo,
         EXISTS (SELECT 1 FROM analyses a WHERE a.paper_id = p.id) AS analyzed
       FROM papers p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN notes n ON n.paper_id = p.id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY p.updated_at DESC, p.id`,
    )
    .all(...args) as (Parameters<typeof rowToMeta>[0] & { category_id: number | null; category_name: string | null; relevant: number; memo: string; analyzed: number })[];
  const paths = new Map(listCategories().map((c) => [c.id, c.path]));
  return rows.map((r) => ({
    ...rowToMeta(r),
    categoryName: r.category_name,
    categoryPath: r.category_id === null ? null : (paths.get(r.category_id) ?? r.category_name),
    relevant: r.relevant === 1,
    memo: r.memo,
    analyzed: r.analyzed === 1,
  }));
}
