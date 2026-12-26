CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX folders_by_owner ON folders (owner_id, name);

-- From here on, live_version 0 means: never published, so nothing can start it.
ALTER TABLE workflows ADD COLUMN folder_id TEXT REFERENCES folders (id) ON DELETE SET NULL;
-- Goes up with every change to the draft and with every publishing, so two open
-- tabs can not overwrite each other without noticing.
ALTER TABLE workflows ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE workflows ADD COLUMN draft_at INTEGER;
-- What you are working on. It may be unfinished, and nothing runs from it.
ALTER TABLE workflows ADD COLUMN draft TEXT CHECK (draft IS NULL OR json_valid(draft));

CREATE INDEX workflows_by_folder ON workflows (folder_id) WHERE folder_id IS NOT NULL;

-- Real data from a test, to pick from while you edit. The step is 'trigger' for
-- what starts the workflow.
CREATE TABLE examples (
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  connector TEXT NOT NULL,
  part TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, step)
) STRICT, WITHOUT ROWID;

-- Tests that really send something. The database refuses the same yes twice.
CREATE TABLE real_tests (
  id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX real_tests_by_workflow ON real_tests (workflow_id);

-- Until then, the next data at the secret address is also kept as an example.
ALTER TABLE trigger_state ADD COLUMN listen_until INTEGER;
