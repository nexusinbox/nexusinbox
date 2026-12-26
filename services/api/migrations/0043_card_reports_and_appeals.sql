-- 0043_card_reports_and_appeals.sql
-- docs/51 stage C: reports of a public card, and a stopped person's request
-- to look at the decision again. Both wait in the same list as reports of
-- messages.
--
-- For a card, `evidence` is the card as this server had it when the report
-- came in; it was public. For an appeal, `sealed` is what the person wrote,
-- and the target is the person themselves.

ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'message'
        CHECK (kind IN ('message', 'card', 'appeal')),
    -- A report: the decision it led to. An appeal: the stop it is about.
    ADD COLUMN IF NOT EXISTS restriction_id UUID
        REFERENCES account_restrictions(id) ON DELETE SET NULL,
    -- The decision also took the reported card down.
    ADD COLUMN IF NOT EXISTS card_removed BOOLEAN NOT NULL DEFAULT FALSE,
    -- Someone without agents can still appeal.
    ALTER COLUMN target_aid DROP NOT NULL;

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_result_check;
ALTER TABLE reports ADD CONSTRAINT reports_result_check
    CHECK (result IN ('none', 'warn', 'suspend', 'ban', 'lift'));

CREATE INDEX IF NOT EXISTS idx_reports_restriction ON reports(restriction_id);
-- One appeal for each stop.
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_one_appeal
    ON reports(restriction_id) WHERE kind = 'appeal';
