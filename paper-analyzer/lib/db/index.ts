import Database from "better-sqlite3";
import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { dataDir } from "@/lib/storage/paths";
import { MIGRATIONS } from "./migrations";

export type Db = Database.Database;

const g = globalThis as { __paperLensDbs?: Map<string, Db> };

function open(file: string): Db {
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let i = current; i < MIGRATIONS.length; i++) {
    // A migration that rebuilds a table other tables point to says so on its first line; foreign keys cannot be
    // switched off inside a transaction, so it is done around it, and checked again before they come back on.
    const fkOff = MIGRATIONS[i].startsWith("-- fk-off");
    if (fkOff) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(MIGRATIONS[i]);
        if (fkOff && (db.pragma("foreign_key_check") as unknown[]).length > 0) throw new Error(`migration ${i + 1} left rows that break a foreign key`);
        db.pragma(`user_version = ${i + 1}`);
      })();
    } finally {
      if (fkOff) db.pragma("foreign_keys = ON");
    }
  }
  importLegacyMeta(db);
  return db;
}

/**
 * Step 1 kept a meta.json per paper and no database. Pick those up once so existing data is not lost.
 * Only runs while the papers table is empty.
 */
function importLegacyMeta(db: Db): void {
  const n = (db.prepare("SELECT COUNT(*) AS n FROM papers").get() as { n: number }).n;
  if (n > 0) return;
  const root = path.join(dataDir(), "papers");
  if (!existsSync(root)) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO papers (id, sha256, file_name, size_bytes, page_count, ocr_pages, sensitive, created_at, updated_at)
     VALUES (@id, @sha256, @fileName, @sizeBytes, @pageCount, @ocrPages, @sensitive, @savedAt, @updatedAt)`,
  );
  for (const id of readdirSync(root)) {
    try {
      const m = JSON.parse(readFileSync(path.join(root, id, "meta.json"), "utf8"));
      insert.run({ ...m, sensitive: m.sensitive ? 1 : 0 });
    } catch {
      /* not a legacy folder */
    }
  }
}

/** One connection per database file, kept across hot reloads in development. */
export function getDb(): Db {
  const file = path.join(dataDir(), "app.db");
  const dbs = (g.__paperLensDbs ??= new Map());
  let db = dbs.get(file);
  if (!db || !db.open) {
    db = open(file);
    dbs.set(file, db);
  }
  return db;
}

/** For tests: close every connection so temporary folders can be removed. */
export function closeAllDbs(): void {
  for (const db of g.__paperLensDbs?.values() ?? []) if (db.open) db.close();
  g.__paperLensDbs?.clear();
}

export const nowIso = () => new Date().toISOString();
