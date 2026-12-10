ALTER TABLE projects ADD COLUMN review_status TEXT NOT NULL DEFAULT 'awaiting_review'
  CHECK (review_status IN ('awaiting_review', 'changes_requested', 'approved'));
ALTER TABLE projects ADD COLUMN revision_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN approved_at TEXT;
ALTER TABLE projects ADD COLUMN approved_by TEXT;
ALTER TABLE comments ADD COLUMN requests_change INTEGER NOT NULL DEFAULT 0 CHECK (requests_change IN (0, 1));

UPDATE comments SET requests_change = 1 WHERE is_owner = 0;
UPDATE projects SET review_status = 'changes_requested', revision_count = 1
WHERE EXISTS (SELECT 1 FROM comments WHERE project_id = projects.id AND status = 'open' AND requests_change = 1);

CREATE TABLE client_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  comment_id TEXT REFERENCES comments(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('comment', 'reply', 'approval')),
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
) STRICT;

CREATE INDEX client_activity_latest ON client_activity(created_at DESC, id DESC);
CREATE INDEX client_activity_by_project ON client_activity(project_id);
CREATE INDEX client_activity_by_comment ON client_activity(comment_id);
CREATE INDEX unread_client_comments ON client_activity(id) WHERE kind = 'comment' AND read_at IS NULL;
CREATE INDEX client_comment_activity ON client_activity(created_at DESC, id DESC) WHERE kind = 'comment';

INSERT INTO client_activity (project_id, comment_id, kind, author, created_at, read_at)
SELECT project_id, id, 'comment', author, created_at, created_at FROM comments WHERE is_owner = 0;

INSERT INTO client_activity (project_id, comment_id, kind, author, created_at)
SELECT c.project_id, c.id, 'reply', r.author, r.created_at
FROM replies r JOIN comments c ON c.id = r.comment_id WHERE r.is_owner = 0;
