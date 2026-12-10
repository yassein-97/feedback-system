CREATE TABLE client_project_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  expires_at INTEGER NOT NULL CHECK (expires_at > 0),
  password_hash TEXT
) STRICT;

CREATE TABLE client_project_link_members (
  link_id TEXT NOT NULL REFERENCES client_project_links(id),
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id),
  PRIMARY KEY (link_id, portfolio_id)
) STRICT;
CREATE INDEX client_project_link_by_portfolio ON client_project_link_members(portfolio_id);
