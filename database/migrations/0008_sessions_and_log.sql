-- A session that began before this moment is over, on every device. Zero ends none.
ALTER TABLE users ADD COLUMN sessions_from INTEGER NOT NULL DEFAULT 0;

-- What you changed is shown in the settings now, newest first.
CREATE INDEX audit_log_by_owner ON audit_log (owner_id, created_at DESC);
