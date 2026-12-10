ALTER TABLE previews ADD COLUMN thumbnail BLOB;
ALTER TABLE comments ADD COLUMN guest_hash TEXT;
ALTER TABLE comments ADD COLUMN edited_at TEXT;
ALTER TABLE replies ADD COLUMN guest_hash TEXT;
ALTER TABLE replies ADD COLUMN edited_at TEXT;

ALTER TABLE projects ADD COLUMN next_comment_number INTEGER NOT NULL DEFAULT 1;
UPDATE projects
SET next_comment_number = COALESCE((SELECT MAX(number) FROM comments WHERE project_id = projects.id), 0) + 1;
