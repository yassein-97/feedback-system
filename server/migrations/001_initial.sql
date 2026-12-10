CREATE TABLE previews (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  preview_id TEXT NOT NULL REFERENCES previews(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE owner_sessions (
  token_hash TEXT PRIMARY KEY,
  account_key TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE share_links (
  token_hash TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;

CREATE UNIQUE INDEX share_links_active_project
ON share_links(project_id) WHERE revoked_at IS NULL;

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number > 0),
  author TEXT NOT NULL,
  is_owner INTEGER NOT NULL CHECK (is_owner IN (0, 1)),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  element_id TEXT,
  x REAL,
  y REAL,
  CHECK (
    (element_id IS NULL AND x IS NULL AND y IS NULL)
    OR (element_id IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL
      AND x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100)
  ),
  UNIQUE (project_id, number)
) STRICT;

CREATE TABLE replies (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  is_owner INTEGER NOT NULL CHECK (is_owner IN (0, 1)),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX replies_by_comment ON replies(comment_id, created_at);
