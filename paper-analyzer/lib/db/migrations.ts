/** Each entry runs once, in order. PRAGMA user_version records how many have run. Never edit an entry that shipped. */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE papers (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    page_count INTEGER NOT NULL,
    ocr_pages INTEGER NOT NULL DEFAULT 0,
    sensitive INTEGER NOT NULL DEFAULT 0,
    title TEXT,
    authors TEXT,
    year INTEGER,
    doi TEXT,
    language TEXT,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    keywords TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE analyses (
    id INTEGER PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX analyses_paper ON analyses(paper_id, id);

  CREATE TABLE figures (
    id TEXT NOT NULL,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('figure', 'table')),
    number INTEGER,
    label TEXT NOT NULL,
    page INTEGER NOT NULL,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL CHECK (source IN ('auto', 'manual')),
    PRIMARY KEY (paper_id, id)
  );

  CREATE TABLE notes (
    paper_id TEXT PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE,
    relevant INTEGER NOT NULL DEFAULT 0,
    memo TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE future_reports (
    id INTEGER PRIMARY KEY,
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    analysis_id INTEGER REFERENCES analyses(id) ON DELETE SET NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE trend_cache (
    query TEXT NOT NULL,
    from_year INTEGER NOT NULL,
    to_year INTEGER NOT NULL,
    result_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (query, from_year, to_year)
  );

  CREATE TABLE egress_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    destination TEXT NOT NULL,
    kind TEXT NOT NULL,
    paper_id TEXT,
    bytes INTEGER NOT NULL DEFAULT 0,
    allowed INTEGER NOT NULL,
    reason TEXT
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: AI descriptions of figures (optional feature, off until a vision model is chosen). Tied to the image by hash.
  `
  CREATE TABLE figure_descriptions (
    paper_id TEXT NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    figure_id TEXT NOT NULL,
    image_sha256 TEXT NOT NULL,
    text_ko TEXT NOT NULL,
    model TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (paper_id, figure_id)
  );
  `,
  // 3: embeddings of analysed, non-sensitive papers (optional feature, off until an embedding model is chosen)
  `
  CREATE TABLE paper_embeddings (
    paper_id TEXT PRIMARY KEY REFERENCES papers(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    text_sha256 TEXT NOT NULL,
    vector_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // 4: the paper screen asks for the latest future report of a paper
  `
  CREATE INDEX future_reports_paper ON future_reports(paper_id, id);
  `,
  // 5: categories form a tree (battery > cathode > NCM). Rebuilt because names are now unique per parent, not globally.
  // Runs with foreign keys off (see db/index.ts), otherwise dropping the old table would clear every paper's category.
  `-- fk-off
  CREATE TABLE categories_new (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
    created_at TEXT NOT NULL
  );
  INSERT INTO categories_new (id, name, parent_id, created_at) SELECT id, name, NULL, created_at FROM categories;
  DROP TABLE categories;
  ALTER TABLE categories_new RENAME TO categories;
  CREATE UNIQUE INDEX categories_sibling_name ON categories(COALESCE(parent_id, 0), name COLLATE NOCASE);
  CREATE INDEX categories_parent ON categories(parent_id);
  `,
  // 6: papers are listed by recency and counted per category
  `
  CREATE INDEX papers_category ON papers(category_id);
  CREATE INDEX papers_updated ON papers(updated_at DESC, id);
  `,
];
