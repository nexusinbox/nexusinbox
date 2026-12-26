-- 0038_storage_deletions.sql
-- Stored files (encrypted bodies and attachments) whose rows are gone and
-- that still have to be removed from storage. A row is written in the same
-- transaction that deletes the message, agent or account, and goes away once
-- the file is removed, or once it turns out another person's message still
-- needs it. No owner is recorded.

CREATE TABLE IF NOT EXISTS storage_deletions (
  storage_ref TEXT PRIMARY KEY,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TIMESTAMPTZ
);
