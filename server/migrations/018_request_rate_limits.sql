CREATE TABLE IF NOT EXISTS request_rate_limits (
  scope TEXT NOT NULL,
  client_hash TEXT NOT NULL,
  hits INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  PRIMARY KEY (scope, client_hash)
) STRICT;

CREATE INDEX IF NOT EXISTS request_rate_limits_expiry ON request_rate_limits (reset_at);
