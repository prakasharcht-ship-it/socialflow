-- What each person chose for all of their workflows.
-- Finished runs are deleted after this many days.
ALTER TABLE users ADD COLUMN keep_days INTEGER NOT NULL DEFAULT 30 CHECK (keep_days BETWEEN 1 AND 365);
-- The most actions in a month. Empty means: no limit.
ALTER TABLE users ADD COLUMN month_limit INTEGER CHECK (month_limit IS NULL OR month_limit > 0);
-- The account that alerts are also sent with, as an email to yourself.
ALTER TABLE users ADD COLUMN alert_connection TEXT REFERENCES connections (id) ON DELETE SET NULL;

-- Runs from this moment on count when Lintel looks whether a workflow keeps
-- failing. It moves when you switch the workflow on or publish a change.
ALTER TABLE workflows ADD COLUMN judged_from INTEGER NOT NULL DEFAULT 0;
-- Why Lintel switched it off by itself. Empty once you have dealt with it.
ALTER TABLE workflows ADD COLUMN switched_off TEXT;

-- Actions that another app has really done. A month begins at 00:00 UTC. The
-- numbers stay when a workflow is deleted.
CREATE TABLE usage (
  owner_id TEXT NOT NULL REFERENCES users (id),
  month TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  actions INTEGER NOT NULL,
  PRIMARY KEY (owner_id, month, workflow_id)
) STRICT, WITHOUT ROWID;

-- Messages in the queue, per day in UTC. Without an owner, because Cloudflare
-- counts them for all of Lintel together.
CREATE TABLE queue_use (
  day TEXT PRIMARY KEY,
  messages INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Phones and computers that get alerts. The address and the keys to reach one
-- are only in `secrets`, encrypted. The id is a fingerprint of the address.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  name TEXT NOT NULL,
  secrets TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

CREATE INDEX devices_by_owner ON devices (owner_id, created_at);

-- What you were told, so that you are told only once.
CREATE TABLE alerts (
  owner_id TEXT NOT NULL REFERENCES users (id),
  -- What it is about, such as one run or one connection.
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  href TEXT NOT NULL,
  -- 0 as long as it is still true. After that, the same thing can be told again.
  is_over INTEGER NOT NULL CHECK (is_over IN (0, 1)),
  told_at INTEGER NOT NULL,
  sent_at INTEGER,
  tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, key)
) STRICT, WITHOUT ROWID;

CREATE INDEX alerts_to_send ON alerts (owner_id) WHERE sent_at IS NULL;
CREATE INDEX runs_failed ON runs (finished_at) WHERE status = 'error';
