-- 0042_reports.sql
-- docs/51 stage B: messages a recipient handed to the operator.
--
-- `sealed` is what the reporter's browser encrypted to the operator's key;
-- this database holds nothing that opens it. The target is kept as the
-- proven identity (no foreign key), so someone who deletes the account
-- before a decision can still be stopped.

CREATE TABLE IF NOT EXISTS reports (
    id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reporter_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
    target_provider     TEXT,
    target_subject_hash TEXT,
    target_aid          TEXT NOT NULL,
    reason              TEXT NOT NULL
                        CHECK (reason IN ('spam', 'harassment', 'fraud', 'illegal', 'other')),
    -- Removed together 30 days after closing, at most 180 after receipt.
    sealed              TEXT,
    -- What the server knows of each message, to check `sealed` against.
    evidence            JSONB,
    received_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_at           TIMESTAMPTZ,
    result              TEXT CHECK (result IN ('none', 'warn', 'suspend', 'ban')),
    CONSTRAINT reports_closed CHECK ((closed_at IS NULL) = (result IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_reports_reporter ON reports(reporter_user_id, received_at);
CREATE INDEX IF NOT EXISTS idx_reports_target ON reports(target_provider, target_subject_hash);

-- One message is reported once. No foreign key to message_index: the
-- message may be deleted while the report is open.
CREATE TABLE IF NOT EXISTS report_messages (
    message_id UUID PRIMARY KEY,
    report_id  BIGINT NOT NULL REFERENCES reports(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_report_messages_report ON report_messages(report_id);
