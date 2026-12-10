CREATE TABLE artifact_thumbnails (
  artifact_id TEXT PRIMARY KEY REFERENCES review_artifacts(id),
  content BLOB NOT NULL
) STRICT;

ALTER TABLE projects ADD COLUMN reminder_hours INTEGER CHECK (reminder_hours BETWEEN 1 AND 168);
ALTER TABLE comments ADD COLUMN reattached_anchor_json TEXT;
ALTER TABLE comments ADD COLUMN reattached_context_json TEXT;
ALTER TABLE version_feedback ADD COLUMN anchor_context_json TEXT;
ALTER TABLE page_versions ADD COLUMN legacy_approved_at TEXT;
ALTER TABLE page_versions ADD COLUMN legacy_approved_by TEXT;

UPDATE page_versions SET legacy_approved_at = p.approved_at, legacy_approved_by = p.approved_by
FROM projects p WHERE page_versions.id = p.active_version_id AND page_versions.artifact_id IS NULL
  AND p.review_status = 'approved';

CREATE TRIGGER legacy_version_approval_immutable BEFORE UPDATE OF legacy_approved_at, legacy_approved_by ON page_versions
BEGIN SELECT RAISE(ABORT, 'legacy approval metadata is immutable'); END;

CREATE UNIQUE INDEX active_version_approver_email ON version_approvals(version_id, approver_email_hash) WHERE revoked_at IS NULL;
