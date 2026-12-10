ALTER TABLE comments ADD COLUMN google_hash TEXT;
ALTER TABLE replies ADD COLUMN google_hash TEXT;

CREATE TABLE google_guest_sessions (
  token_hash TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

CREATE TABLE google_guest_nonces (
  nonce_hash TEXT PRIMARY KEY,
  guest_hash TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX google_guest_nonces_by_project ON google_guest_nonces(project_id);

CREATE TABLE comment_attachments (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  media_type TEXT NOT NULL,
  content BLOB NOT NULL
) STRICT;
CREATE INDEX comment_attachments_by_comment ON comment_attachments(comment_id);
