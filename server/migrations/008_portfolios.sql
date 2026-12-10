CREATE TABLE portfolios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  client_name TEXT CHECK (client_name IS NULL OR length(trim(client_name)) BETWEEN 1 AND 100),
  created_at TEXT NOT NULL,
  cancelled_at TEXT
) STRICT;

ALTER TABLE projects ADD COLUMN portfolio_id TEXT REFERENCES portfolios(id) ON DELETE RESTRICT;
ALTER TABLE projects ADD COLUMN archived_at TEXT;

INSERT INTO portfolios(id, name, created_at) SELECT id, name, created_at FROM projects;
UPDATE projects SET portfolio_id = id;
CREATE INDEX projects_by_portfolio ON projects(portfolio_id, archived_at);

-- Legacy creation and URLs continue to treat each previous project as one page.
CREATE TRIGGER projects_create_singleton_portfolio AFTER INSERT ON projects
WHEN NEW.portfolio_id IS NULL BEGIN
  INSERT INTO portfolios(id, name, created_at) VALUES (NEW.id, NEW.name, NEW.created_at);
  UPDATE projects SET portfolio_id = NEW.id WHERE id = NEW.id;
END;

CREATE TRIGGER projects_require_portfolio BEFORE UPDATE OF portfolio_id ON projects
WHEN NEW.portfolio_id IS NULL BEGIN
  SELECT RAISE(ABORT, 'A page must belong to a portfolio.');
END;
