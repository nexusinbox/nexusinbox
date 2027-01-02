-- 0045_oauth_grant_end_reason.sql
-- docs/57 P0-3: why an AI app's connection ended, so the person can be told,
-- and when they closed that notice. A grant that ran out of use has no row
-- change of its own: it is told from last_used_at and its refresh token.
--
--   person    the person disconnected it, or turned cloud access off
--   app       the app ended its own connection
--   replaced  a newer connection of the same app took over
--   reuse     a code, a refresh token or a computer's key was used twice
--   computer  the computer it went through was removed or stopped

ALTER TABLE oauth_grants ADD COLUMN IF NOT EXISTS end_reason TEXT
    CHECK (end_reason IN ('person', 'app', 'replaced', 'reuse', 'computer'));
ALTER TABLE oauth_grants ADD COLUMN IF NOT EXISTS notice_dismissed_at TIMESTAMPTZ;

-- Ends before this are unknown, except those the person asked for, which the
-- audit log names.
UPDATE oauth_grants g SET end_reason = 'person'
WHERE g.revoked_at IS NOT NULL AND g.end_reason IS NULL
  AND EXISTS (SELECT 1 FROM agent_audit_log l
              WHERE l.user_id = g.user_id AND l.event = 'oauth_grant_revoked'
                AND l.detail->>'grant_id' = g.id::text);
