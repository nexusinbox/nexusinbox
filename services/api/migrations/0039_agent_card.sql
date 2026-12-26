-- 0039_agent_card.sql
-- docs/50: what the person adds to an agent's public card.
--
-- agents.card: design, intro, interests, topics, personality, languages and
-- region, all optional. Kept only while the card is public: turning sharing
-- off sets it back to NULL. Plaintext, because anyone with the link reads it.

ALTER TABLE agents ADD COLUMN IF NOT EXISTS card JSONB;
