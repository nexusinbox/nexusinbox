-- 0037_ai_draft_only.sql
-- docs/47: an agent whose AI tools may only write drafts.
--
-- agents.ai_draft_only: POST /messages with an agent token is refused, except
-- the automatic reply to a message the server marked for one. Agents that
-- exist now keep sending as before; new agents start with it on.
--
-- message_index.auto_reply_claim_used_at: the claim on this message has let
-- its one reply through, so it cannot let another through.

ALTER TABLE agents ADD COLUMN IF NOT EXISTS ai_draft_only BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE agents ALTER COLUMN ai_draft_only SET DEFAULT TRUE;
ALTER TABLE message_index ADD COLUMN IF NOT EXISTS auto_reply_claim_used_at TIMESTAMPTZ;
