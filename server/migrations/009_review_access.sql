ALTER TABLE share_links ADD COLUMN expires_at INTEGER CHECK (expires_at > 0);
ALTER TABLE share_links ADD COLUMN password_hash TEXT;
ALTER TABLE google_guest_sessions ADD COLUMN email_hash TEXT;

CREATE TABLE portfolio_share_links (
  token_hash TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  password_hash TEXT
) STRICT;

CREATE UNIQUE INDEX portfolio_share_links_active
ON portfolio_share_links(portfolio_id) WHERE revoked_at IS NULL;

CREATE TABLE review_grant_sessions (
  token_hash TEXT NOT NULL,
  grant_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  PRIMARY KEY (token_hash, grant_hash)
) STRICT;
CREATE INDEX review_grant_sessions_by_grant ON review_grant_sessions(grant_hash);

CREATE TABLE page_approvers (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  PRIMARY KEY (project_id, email_hash)
) STRICT;

CREATE TABLE page_approval_policy (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  required INTEGER NOT NULL CHECK (required BETWEEN 1 AND 20),
  revision INTEGER NOT NULL CHECK (revision >= 1)
) STRICT;
