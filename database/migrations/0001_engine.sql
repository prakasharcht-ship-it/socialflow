-- Every table except users and settings belongs to an owner, directly or
-- through its workflow, so more users can be added later.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

INSERT INTO users (id, name, created_at) VALUES ('owner', 'Owner', 0);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT, WITHOUT ROWID;

CREATE TABLE workflows (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL,
  is_on INTEGER NOT NULL DEFAULT 0 CHECK (is_on IN (0, 1)),
  live_version INTEGER NOT NULL,
  max_at_once INTEGER NOT NULL DEFAULT 5 CHECK (max_at_once > 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX workflows_by_owner ON workflows (owner_id, created_at);

-- A frozen copy of the trigger and steps. Rows are added, never changed.
CREATE TABLE workflow_versions (
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  definition TEXT NOT NULL CHECK (json_valid(definition)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, version)
) STRICT, WITHOUT ROWID;

CREATE TABLE trigger_state (
  workflow_id TEXT PRIMARY KEY REFERENCES workflows (id) ON DELETE CASCADE,
  webhook_token TEXT NOT NULL UNIQUE
) STRICT, WITHOUT ROWID;

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  -- Identifies what started the run. The database refuses the same key twice.
  trigger_key TEXT NOT NULL,
  trigger_data TEXT NOT NULL CHECK (json_valid(trigger_data)),
  status TEXT NOT NULL CHECK (status IN (
    'waiting', 'running', 'delayed', 'success', 'filtered',
    'error', 'retrying', 'on hold', 'stopped'
  )),
  -- The step to do next. Moves only together with saving a finished step.
  position INTEGER NOT NULL DEFAULT 0,
  -- Failed tries of the current step.
  tries INTEGER NOT NULL DEFAULT 0,
  -- Times the server stopped in the middle of the current step.
  crashes INTEGER NOT NULL DEFAULT 0,
  -- Set while a worker is busy with this run, so two can never work on it.
  lease TEXT,
  -- When the minute tick should look at this run if nothing else has.
  wake_at INTEGER,
  -- Waiting only because too many runs of the workflow are going on.
  blocked INTEGER NOT NULL DEFAULT 0 CHECK (blocked IN (0, 1)),
  message TEXT,
  replay_of TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (workflow_id, trigger_key)
) STRICT;

CREATE INDEX runs_to_wake ON runs (wake_at) WHERE wake_at IS NOT NULL;
CREATE INDEX runs_running ON runs (workflow_id) WHERE status = 'running';
CREATE INDEX runs_blocked ON runs (workflow_id, created_at) WHERE blocked = 1;
CREATE INDEX runs_recent ON runs (owner_id, created_at DESC);
CREATE INDEX runs_by_workflow ON runs (workflow_id, created_at DESC);

CREATE TABLE run_steps (
  run_id TEXT NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  step_key TEXT NOT NULL,
  connector TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'running', 'success', 'filtered', 'error', 'retrying', 'on hold'
  )),
  attempts INTEGER NOT NULL DEFAULT 1,
  input TEXT,
  output TEXT,
  notes TEXT,
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  PRIMARY KEY (run_id, position)
) STRICT, WITHOUT ROWID;

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  what TEXT NOT NULL,
  workflow_id TEXT,
  created_at INTEGER NOT NULL
) STRICT;
