CREATE TABLE review_artifacts (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE review_artifact_files (
  artifact_id TEXT NOT NULL REFERENCES review_artifacts(id),
  path TEXT NOT NULL,
  media_type TEXT NOT NULL,
  content BLOB NOT NULL,
  PRIMARY KEY (artifact_id, path)
) STRICT;

CREATE TABLE page_versions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES projects(id),
  number INTEGER NOT NULL CHECK (number >= 1),
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  summary TEXT NOT NULL DEFAULT '',
  artifact_id TEXT REFERENCES review_artifacts(id),
  activated_at TEXT,
  UNIQUE (page_id, number),
  UNIQUE (page_id, id)
) STRICT;

ALTER TABLE projects ADD COLUMN active_version_id TEXT REFERENCES page_versions(id);
ALTER TABLE projects ADD COLUMN deployed_version_id TEXT REFERENCES page_versions(id);
ALTER TABLE projects ADD COLUMN revision_limit INTEGER CHECK (revision_limit BETWEEN 1 AND 100);

CREATE TABLE review_rounds (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES projects(id),
  version_id TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  state TEXT NOT NULL CHECK (state IN ('open', 'paused', 'submitted', 'approved', 'closed')),
  due_at TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  sent_at TEXT,
  submitted_at TEXT,
  FOREIGN KEY (page_id, version_id) REFERENCES page_versions(page_id, id),
  UNIQUE (page_id, number),
  UNIQUE (version_id),
  UNIQUE (page_id, version_id, id)
) STRICT;

CREATE TABLE version_approvals (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  round_id TEXT NOT NULL,
  approver_key TEXT NOT NULL,
  approver_email_hash TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (page_id, version_id, round_id) REFERENCES review_rounds(page_id, version_id, id)
) STRICT;
CREATE UNIQUE INDEX active_version_approver ON version_approvals(version_id, approver_key) WHERE revoked_at IS NULL;

CREATE TABLE approval_decisions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  round_id TEXT NOT NULL,
  approved_at TEXT NOT NULL,
  revoked_at TEXT,
  FOREIGN KEY (page_id, version_id, round_id) REFERENCES review_rounds(page_id, version_id, id)
) STRICT;
CREATE UNIQUE INDEX active_approval_decision ON approval_decisions(version_id) WHERE revoked_at IS NULL;

CREATE TABLE page_change_requests (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  deployed_version_id TEXT NOT NULL,
  draft_version_id TEXT NOT NULL,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (page_id, deployed_version_id) REFERENCES page_versions(page_id, id),
  FOREIGN KEY (page_id, draft_version_id) REFERENCES page_versions(page_id, id)
) STRICT;

ALTER TABLE comments ADD COLUMN version_id TEXT REFERENCES page_versions(id);
ALTER TABLE comments ADD COLUMN round_id TEXT REFERENCES review_rounds(id);
ALTER TABLE comments ADD COLUMN deleted_at TEXT;
ALTER TABLE comments ADD COLUMN mandatory INTEGER NOT NULL DEFAULT 0 CHECK (mandatory IN (0,1));
ALTER TABLE comments ADD COLUMN scope TEXT CHECK (scope IN ('in_scope','out_of_scope','clarification'));
ALTER TABLE comments ADD COLUMN context_json TEXT;
ALTER TABLE comments ADD COLUMN anchor_json TEXT;
ALTER TABLE comments ADD COLUMN correction_for TEXT REFERENCES comments(id);
ALTER TABLE replies ADD COLUMN deleted_at TEXT;
ALTER TABLE comment_attachments ADD COLUMN deleted_at TEXT;

CREATE UNIQUE INDEX comments_by_page_and_id ON comments(project_id, id);
CREATE INDEX active_comments_by_version ON comments(version_id, number) WHERE deleted_at IS NULL;

CREATE TABLE version_feedback (
  page_id TEXT NOT NULL,
  version_id TEXT NOT NULL,
  comment_id TEXT NOT NULL,
  carried_at TEXT NOT NULL,
  anchor_json TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  scope TEXT CHECK (scope IN ('in_scope','out_of_scope','clarification')),
  PRIMARY KEY (version_id, comment_id),
  FOREIGN KEY (page_id, version_id) REFERENCES page_versions(page_id, id),
  FOREIGN KEY (page_id, comment_id) REFERENCES comments(project_id, id)
) STRICT;

CREATE TABLE message_revisions (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES projects(id),
  comment_id TEXT NOT NULL REFERENCES comments(id),
  reply_id TEXT REFERENCES replies(id),
  body TEXT NOT NULL,
  attachment_ids TEXT NOT NULL,
  replaced_at TEXT NOT NULL
) STRICT;

CREATE TABLE review_requests (
  page_id TEXT NOT NULL REFERENCES projects(id),
  version_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  operation TEXT NOT NULL,
  request_key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  result TEXT NOT NULL,
  PRIMARY KEY (page_id, actor, operation, request_key),
  FOREIGN KEY (page_id, version_id) REFERENCES page_versions(page_id, id)
) STRICT;

CREATE TABLE preview_sessions (
  token_hash TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES projects(id),
  version_id TEXT NOT NULL,
  grant_hash TEXT NOT NULL,
  unlock_session TEXT,
  owner_session TEXT,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (page_id, version_id) REFERENCES page_versions(page_id, id)
) STRICT;
CREATE INDEX preview_session_expiry ON preview_sessions(expires_at);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  portfolio_id TEXT,
  page_id TEXT,
  version_id TEXT,
  round_id TEXT,
  target_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  correlation_id TEXT NOT NULL
) STRICT;
CREATE INDEX audit_by_page_at ON audit_events(page_id, occurred_at DESC);
CREATE INDEX audit_by_action_at ON audit_events(action, occurred_at DESC);
CREATE INDEX audit_by_at ON audit_events(occurred_at DESC);

INSERT INTO page_versions (id,page_id,number,name,author,created_at,activated_at)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
  id,1,'Legacy review','Legacy workspace',created_at,created_at FROM projects;
UPDATE projects SET active_version_id = (SELECT id FROM page_versions WHERE page_id = projects.id);
INSERT INTO review_rounds (id,page_id,version_id,number,state)
SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
  id,active_version_id,1,CASE review_status WHEN 'approved' THEN 'approved' ELSE 'open' END FROM projects;
UPDATE comments SET
  version_id = (SELECT active_version_id FROM projects WHERE id = project_id),
  round_id = (SELECT id FROM review_rounds WHERE page_id = project_id), mandatory = requests_change;

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit is append-only'); END;
CREATE TRIGGER version_metadata_immutable BEFORE UPDATE OF id, page_id, number, name, author, created_at, summary, artifact_id ON page_versions
BEGIN SELECT RAISE(ABORT, 'version metadata is immutable'); END;
CREATE TRIGGER version_no_delete BEFORE DELETE ON page_versions BEGIN SELECT RAISE(ABORT, 'review versions are retained'); END;
CREATE TRIGGER artifact_no_update BEFORE UPDATE ON review_artifacts BEGIN SELECT RAISE(ABORT, 'artifact is immutable'); END;
CREATE TRIGGER artifact_no_delete BEFORE DELETE ON review_artifacts BEGIN SELECT RAISE(ABORT, 'artifact is immutable'); END;
CREATE TRIGGER artifact_files_no_update BEFORE UPDATE ON review_artifact_files BEGIN SELECT RAISE(ABORT, 'artifact is immutable'); END;
CREATE TRIGGER artifact_files_no_delete BEFORE DELETE ON review_artifact_files BEGIN SELECT RAISE(ABORT, 'artifact is immutable'); END;
CREATE TRIGGER artifact_files_no_extend BEFORE INSERT ON review_artifact_files
WHEN EXISTS (SELECT 1 FROM page_versions WHERE artifact_id = NEW.artifact_id)
BEGIN SELECT RAISE(ABORT, 'artifact is sealed'); END;
CREATE TRIGGER bind_comment_insert BEFORE INSERT ON comments
WHEN NOT EXISTS (SELECT 1 FROM review_rounds WHERE page_id = NEW.project_id AND version_id = NEW.version_id AND id = NEW.round_id)
BEGIN SELECT RAISE(ABORT, 'comment is outside its review round'); END;
CREATE TRIGGER bind_comment_update BEFORE UPDATE OF project_id, version_id, round_id ON comments
BEGIN SELECT RAISE(ABORT, 'comment provenance is immutable'); END;
CREATE TRIGGER bind_page_versions BEFORE UPDATE OF active_version_id, deployed_version_id ON projects
WHEN (NEW.active_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM page_versions WHERE page_id = NEW.id AND id = NEW.active_version_id AND activated_at IS NOT NULL
  )) OR (NEW.deployed_version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM page_versions WHERE page_id = NEW.id AND id = NEW.deployed_version_id AND artifact_id IS NOT NULL
  ))
BEGIN SELECT RAISE(ABORT, 'version belongs to another page or is unavailable'); END;
