-- Set when a request may have arrived in the other app although no answer came.
-- From then on Lintel first looks there before it sends anything again.
ALTER TABLE run_steps ADD COLUMN unsure_since INTEGER;

-- How much of the free AI was used, per day in UTC, because that is when
-- Cloudflare starts counting anew.
CREATE TABLE ai_use (
  owner_id TEXT NOT NULL REFERENCES users (id),
  day TEXT NOT NULL,
  neurons REAL NOT NULL,
  PRIMARY KEY (owner_id, day)
) STRICT, WITHOUT ROWID;
