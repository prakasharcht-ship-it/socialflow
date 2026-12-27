-- Apps outside of Lintel that may work in it in the name of the owner, such as
-- Claude. Their tokens are not here. Without its row, a token is worth nothing.
CREATE TABLE helpers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  -- What it calls itself, and the web address that proves who it is.
  name TEXT NOT NULL,
  client TEXT NOT NULL,
  -- 0: it may only look. 1: it may also build, publish, switch and run.
  may_change INTEGER NOT NULL CHECK (may_change IN (0, 1)),
  created_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT, WITHOUT ROWID;

CREATE INDEX helpers_by_owner ON helpers (owner_id, created_at);
