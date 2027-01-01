PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS manga (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  genres TEXT NOT NULL DEFAULT '',
  cover_url TEXT NOT NULL DEFAULT '',
  rights_basis TEXT NOT NULL CHECK (rights_basis IN ('owned','licensed','public_domain')),
  rights_note TEXT NOT NULL,
  rights_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (rights_confirmed IN (0,1)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT PRIMARY KEY,
  manga_id TEXT NOT NULL REFERENCES manga(id) ON DELETE CASCADE,
  chapter_number REAL NOT NULL,
  title TEXT NOT NULL,
  reader_url TEXT NOT NULL,
  reader_mode TEXT NOT NULL DEFAULT 'external' CHECK (reader_mode IN ('external','embed')),
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0,1)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (manga_id, chapter_number)
);

CREATE INDEX IF NOT EXISTS manga_status_updated_idx ON manga(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS chapters_manga_number_idx ON chapters(manga_id, chapter_number);
CREATE INDEX IF NOT EXISTS chapters_published_idx ON chapters(manga_id, published, chapter_number);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip_hash TEXT NOT NULL,
  attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS admin_login_attempts_ip_time_idx ON admin_login_attempts(ip_hash, attempted_at);

CREATE TABLE IF NOT EXISTS rights_reports (
  id TEXT PRIMARY KEY,
  content_url TEXT NOT NULL,
  work_title TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','reviewing','resolved')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS rights_reports_status_created_idx ON rights_reports(status, created_at DESC);
