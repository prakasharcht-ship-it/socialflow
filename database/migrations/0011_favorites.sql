-- The workflows that somebody marked with a star, to find them faster. It
-- changes nothing about what runs.
ALTER TABLE workflows ADD COLUMN is_favorite INTEGER NOT NULL DEFAULT 0 CHECK (is_favorite IN (0, 1));
