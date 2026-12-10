CREATE INDEX version_feedback_by_comment_status ON version_feedback(comment_id, status);

-- Existing imported previews can resume feedback once their submitted requests are resolved.
UPDATE review_rounds AS r SET state = 'open'
WHERE r.state = 'submitted' AND EXISTS (
  SELECT 1 FROM projects p JOIN page_versions v ON v.id = p.active_version_id
  JOIN portfolios f ON f.id = p.portfolio_id
  WHERE p.id = r.page_id AND v.id = r.version_id AND v.artifact_id IS NULL
    AND p.archived_at IS NULL AND f.cancelled_at IS NULL
) AND NOT EXISTS (
  SELECT 1 FROM comments c WHERE c.version_id = r.version_id AND c.status = 'open' AND c.mandatory = 1 AND c.deleted_at IS NULL
);

UPDATE projects AS p SET review_status = 'awaiting_review'
WHERE p.review_status = 'changes_requested' AND p.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM portfolios f WHERE f.id = p.portfolio_id AND f.cancelled_at IS NULL)
  AND EXISTS (SELECT 1 FROM review_rounds r WHERE r.version_id = p.active_version_id AND r.state = 'open')
  AND NOT EXISTS (
    SELECT 1 FROM comments c WHERE c.project_id = p.id AND c.mandatory = 1 AND c.deleted_at IS NULL
      AND ((c.version_id = p.active_version_id AND c.status = 'open') OR EXISTS (
        SELECT 1 FROM version_feedback f WHERE f.comment_id = c.id AND f.version_id = p.active_version_id AND f.status = 'open'
      ))
  );

UPDATE projects AS p SET review_status = 'changes_requested'
WHERE p.review_status = 'awaiting_review' AND p.archived_at IS NULL
  AND EXISTS (SELECT 1 FROM portfolios f WHERE f.id = p.portfolio_id AND f.cancelled_at IS NULL)
  AND EXISTS (SELECT 1 FROM review_rounds r WHERE r.version_id = p.active_version_id AND r.state IN ('open', 'paused'))
  AND EXISTS (
    SELECT 1 FROM comments c WHERE c.version_id = p.active_version_id AND c.status = 'open' AND c.mandatory = 1 AND c.deleted_at IS NULL
  );
