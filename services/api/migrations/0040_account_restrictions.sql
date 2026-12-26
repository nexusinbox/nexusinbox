-- 0040_account_restrictions.sql
-- docs/51: warnings, temporary stops and bans, one row per decision.
--
-- Keyed on the proven identity (user_identities.provider, subject_hash) and
-- not on users.id, with no foreign key: a ban has to outlive the account it
-- was made for. Holds no name, address or message.

CREATE TABLE IF NOT EXISTS account_restrictions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider        TEXT NOT NULL,
    subject_hash    TEXT NOT NULL,
    level           TEXT NOT NULL CHECK (level IN ('warn', 'suspend', 'ban')),
    reason          TEXT NOT NULL
                    CHECK (reason IN ('spam', 'harassment', 'fraud', 'illegal', 'other')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Only a temporary stop has an end.
    until           TIMESTAMPTZ,
    lifted_at       TIMESTAMPTZ,
    -- When the person closed the notice of a warning.
    acknowledged_at TIMESTAMPTZ,
    CONSTRAINT account_restrictions_until CHECK ((level = 'suspend') = (until IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_account_restrictions_subject
    ON account_restrictions(provider, subject_hash);
