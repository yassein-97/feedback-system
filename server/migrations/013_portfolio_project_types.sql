ALTER TABLE portfolios ADD COLUMN project_type TEXT NOT NULL DEFAULT 'single'
  CHECK (project_type IN ('single', 'multiple', 'website'));

UPDATE portfolios SET project_type = 'multiple' WHERE id IN (
  SELECT portfolio_id FROM projects GROUP BY portfolio_id HAVING COUNT(*) > 1
);

CREATE TABLE portfolio_creation_requests (
  request_key TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  portfolio_id TEXT NOT NULL REFERENCES portfolios(id),
  page_ids TEXT NOT NULL
) STRICT;
