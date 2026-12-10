CREATE TABLE internal_feedback_notes (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  round_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 3000),
  created_at TEXT NOT NULL,
  FOREIGN KEY (page_id, version_id, round_id) REFERENCES review_rounds(page_id, version_id, id),
  FOREIGN KEY (page_id, comment_id) REFERENCES comments(project_id, id)
) STRICT;

CREATE INDEX staff_notes_by_version_comment ON internal_feedback_notes(version_id, comment_id, created_at);

CREATE TRIGGER notes_require_review_membership BEFORE INSERT ON internal_feedback_notes
WHEN NOT EXISTS (
  SELECT 1 FROM comments c WHERE c.project_id = NEW.page_id AND c.id = NEW.comment_id AND c.deleted_at IS NULL
    AND (c.version_id = NEW.version_id OR EXISTS (
      SELECT 1 FROM version_feedback f WHERE f.page_id = NEW.page_id AND f.version_id = NEW.version_id AND f.comment_id = c.id
    ))
)
BEGIN SELECT RAISE(ABORT, 'Comment is outside this review.'); END;

CREATE TRIGGER notes_no_update BEFORE UPDATE ON internal_feedback_notes
BEGIN SELECT RAISE(ABORT, 'Internal notes are append-only.'); END;
CREATE TRIGGER notes_no_delete BEFORE DELETE ON internal_feedback_notes
BEGIN SELECT RAISE(ABORT, 'Internal notes are append-only.'); END;

CREATE TABLE device_signoffs (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  round_id TEXT NOT NULL,
  approver_key TEXT NOT NULL,
  approver_email_hash TEXT NOT NULL,
  width INTEGER NOT NULL CHECK (width BETWEEN 1 AND 16384),
  height INTEGER NOT NULL CHECK (height BETWEEN 1 AND 16384),
  created_at TEXT NOT NULL,
  FOREIGN KEY (page_id, version_id, round_id) REFERENCES review_rounds(page_id, version_id, id),
  UNIQUE (version_id, width, height, approver_key),
  UNIQUE (version_id, width, height, approver_email_hash)
) STRICT;

CREATE TRIGGER device_signoffs_no_update BEFORE UPDATE ON device_signoffs
BEGIN SELECT RAISE(ABORT, 'Viewport sign-offs are append-only.'); END;
CREATE TRIGGER device_signoffs_no_delete BEFORE DELETE ON device_signoffs
BEGIN SELECT RAISE(ABORT, 'Viewport sign-offs are append-only.'); END;
