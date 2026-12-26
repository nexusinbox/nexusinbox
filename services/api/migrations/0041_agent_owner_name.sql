-- 0041_agent_owner_name.sql
-- docs/52: the name a person goes by with one agent, '' when they give none.
--
-- Shown to the people the agent talks with and on its public card, in place
-- of users.display_name, which only its owner sees from now on. It moves out
-- of agents.card (0039) because conversations need it without a public card.

ALTER TABLE agents ADD COLUMN IF NOT EXISTS owner_name TEXT NOT NULL DEFAULT '';

UPDATE agents
SET owner_name = COALESCE(card->>'owner_name', ''),
    card = card - 'owner_name'
WHERE card ? 'owner_name';
