-- Linked accounts. Keys, passwords and tokens are only in `secrets`, encrypted.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL,
  connector TEXT NOT NULL,
  sign_in TEXT NOT NULL,
  -- The boxes that are not secret, so they can be shown and changed later.
  details TEXT NOT NULL CHECK (json_valid(details)),
  secrets TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ready', 'needs approval', 'needs reconnecting')),
  problem TEXT,
  proven INTEGER NOT NULL DEFAULT 0 CHECK (proven IN (0, 1)),
  expires_at INTEGER,
  -- When the minute tick should renew a sign-in that lasts for days or weeks.
  renew_at INTEGER,
  -- Set while someone is renewing. Many renewal keys work only once.
  renewing_until INTEGER,
  -- An approval on the app's own page that has been started: a fingerprint of
  -- the one-time code that must come back, and the encrypted proof to send.
  approval_state TEXT UNIQUE,
  approval_proof TEXT,
  approval_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX connections_by_owner ON connections (owner_id, created_at);
CREATE INDEX connections_to_renew ON connections (renew_at) WHERE renew_at IS NOT NULL;

-- Keys of items that were handled or already existed. The database refuses the
-- same key twice, and this outlives the run history.
CREATE TABLE seen_items (
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, key)
) STRICT, WITHOUT ROWID;

-- The next scheduled time or look. Empty while the workflow is off.
ALTER TABLE trigger_state ADD COLUMN next_at INTEGER;
-- Minutes between two looks. Empty for a schedule.
ALTER TABLE trigger_state ADD COLUMN every INTEGER;
-- 0 means: the next look only saves what already exists, and runs nothing.
ALTER TABLE trigger_state ADD COLUMN primed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trigger_state ADD COLUMN checked_at INTEGER;
-- Set while Lintel looks. If it stays set, the look was cut off halfway.
ALTER TABLE trigger_state ADD COLUMN looking_since INTEGER;
ALTER TABLE trigger_state ADD COLUMN found INTEGER;
ALTER TABLE trigger_state ADD COLUMN problem TEXT;
-- 1 means: this problem does not go away by itself.
ALTER TABLE trigger_state ADD COLUMN needs_you INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trigger_state ADD COLUMN tidied_at INTEGER NOT NULL DEFAULT 0;

CREATE INDEX triggers_due ON trigger_state (next_at) WHERE next_at IS NOT NULL;

-- Why a run is on hold: 'unclear', 'many' or 'connection'.
ALTER TABLE runs ADD COLUMN hold TEXT;
ALTER TABLE runs ADD COLUMN hold_connection TEXT;
UPDATE runs SET hold = 'unclear' WHERE status = 'on hold';

CREATE INDEX runs_held ON runs (workflow_id, hold) WHERE hold IS NOT NULL;
CREATE INDEX runs_waiting_for ON runs (hold_connection) WHERE hold_connection IS NOT NULL;
