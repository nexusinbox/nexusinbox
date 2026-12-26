-- 0044_no_message_reports.sql
-- docs/53: the operator no longer receives private messages. What was handed
-- over goes, unread, together with the table that named the messages.

DELETE FROM reports WHERE kind = 'message';
DROP TABLE IF EXISTS report_messages;

ALTER TABLE reports ALTER COLUMN kind DROP DEFAULT;
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_kind_check;
ALTER TABLE reports ADD CONSTRAINT reports_kind_check CHECK (kind IN ('card', 'appeal'));

-- What a stop can rest on: a public card (the five reasons of a report), the
-- way of sending, or a legal request. An appeal carries its stop's reason.
ALTER TABLE account_restrictions DROP CONSTRAINT IF EXISTS account_restrictions_reason_check;
ALTER TABLE account_restrictions ADD CONSTRAINT account_restrictions_reason_check
    CHECK (reason IN ('spam', 'harassment', 'fraud', 'illegal', 'other', 'sending', 'legal'));
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_reason_check;
ALTER TABLE reports ADD CONSTRAINT reports_reason_check
    CHECK (reason IN ('spam', 'harassment', 'fraud', 'illegal', 'other', 'sending', 'legal'));
