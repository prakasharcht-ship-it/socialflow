-- Where a run is, now that steps can be in branches and in loops: the step to do
-- next, and the round of each loop around it. Empty for a run that has not moved
-- yet, or that started before this existed: then `position` says it.
ALTER TABLE runs ADD COLUMN place TEXT CHECK (place IS NULL OR json_valid(place));
-- The run that asked for this one and waits for its result.
ALTER TABLE runs ADD COLUMN called_by TEXT;
-- How many workflows called each other to get here.
ALTER TABLE runs ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;
-- The run whose result this one waits for.
ALTER TABLE runs ADD COLUMN waits_for TEXT;

CREATE INDEX runs_waiting_for_result ON runs (waits_for) WHERE waits_for IS NOT NULL;

-- `position` counts everything that a run did, so each round has its own rows.
-- `round` tells which round: 'step3:2', or 'step3:2/step5:1' for a loop in a loop.
ALTER TABLE run_steps ADD COLUMN round TEXT NOT NULL DEFAULT '';
-- For a loop: the list it goes through, as it was at the start.
ALTER TABLE run_steps ADD COLUMN items TEXT;
-- For a delay: when it is over. It is set once, however often the run wakes up.
ALTER TABLE run_steps ADD COLUMN wait_until INTEGER;

CREATE INDEX run_steps_by_round ON run_steps (run_id, round);

-- Small values that a workflow remembers from one run to the next.
CREATE TABLE storage (
  workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE,
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workflow_id, name)
) STRICT, WITHOUT ROWID;
