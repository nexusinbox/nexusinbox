// What a request's own card may say about where it stands (docs/49). The
// same state as "この会話の依頼" above it, by message: a card never calls
// something settled that the conversation could not match up.

import type { ConversationRequests } from "@nexusinbox/core/request-state";

export type CardStanding =
  /** The answer matches its request: settled. */
  | "agreed"
  /** Sent, and the other side has not answered. */
  | "waiting_for_them"
  /** The request it answers is not here. */
  | "missing_original"
  /** Answers contradict each other. */
  | "conflict"
  /** Nothing to add: still being read, answered, or not counted. */
  | "none";

const SHOWN: readonly string[] = ["agreed", "waiting_for_them", "missing_original", "conflict"];

export function cardStandings(
  facts: ConversationRequests,
  /** Messages are still being read: a missing request may yet turn up. */
  loading: boolean,
): Map<string, CardStanding> {
  const out = new Map<string, CardStanding>();
  for (const request of facts.requests) {
    if (loading && request.state !== "waiting_for_them") continue;
    if (!SHOWN.includes(request.state)) continue;
    for (const id of request.evidence) out.set(id, request.state as CardStanding);
  }
  return out;
}
