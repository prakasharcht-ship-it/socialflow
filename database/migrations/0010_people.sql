-- Other people can work in this Lintel, each with workflows and connections of
-- their own. The first row, 'owner', is the person whose Cloudflare account this
-- is, and who signs in with the code that is stored there. Everybody else has a
-- code of their own. Only its fingerprint is here, so nobody can read it.
ALTER TABLE users ADD COLUMN code_hash TEXT;
-- While this is set, they can not come in, and nothing of theirs runs.
ALTER TABLE users ADD COLUMN paused_at INTEGER;
-- The most actions in a month that the owner gives them. Empty means: no limit.
ALTER TABLE users ADD COLUMN allowance INTEGER CHECK (allowance IS NULL OR allowance > 0);
ALTER TABLE users ADD COLUMN seen_at INTEGER;

CREATE UNIQUE INDEX users_by_code ON users (code_hash) WHERE code_hash IS NOT NULL;

-- A link that lets one person in, once. Of the secret in it, only the
-- fingerprint is here. The row goes away when somebody uses it.
CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  allowance INTEGER NOT NULL CHECK (allowance > 0),
  -- Somebody who is already here and only needs a new code.
  user_id TEXT UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Messages in the queue for each person who was invited, per day in UTC. All of
-- Lintel together is counted in queue_use.
CREATE TABLE step_use (
  owner_id TEXT NOT NULL REFERENCES users (id),
  day TEXT NOT NULL,
  messages INTEGER NOT NULL,
  PRIMARY KEY (owner_id, day)
) STRICT, WITHOUT ROWID;
