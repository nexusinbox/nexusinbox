// The first-run Home (docs/49 stage 2): shown until the person has talked
// with anyone but their own agents. Every step is judged from what the
// server has, so it reads the same on another device. Pure, unit tested.

import type { Agent, ContactEntry, MessageIndexEntry } from "../api/types";
import type { AttentionItem } from "./attention";

type List = { messages: MessageIndexEntry[]; total: number };

const didsOf = (agents: Agent[]) => new Set(agents.flatMap((a) => [a.did, ...(a.dids ?? [])]));

/** False while anything is unknown: someone with contacts never sees it by mistake. */
export function isFirstRun(input: {
  agents: Agent[];
  contacts: ContactEntry[] | undefined;
  /** The inbox, the sent and the archived rows; undefined when not read. */
  lists: Array<List | undefined>;
  /** What waits for the person; null while unknown. */
  waiting: AttentionItem[] | null;
}): boolean {
  const { agents, contacts, lists, waiting } = input;
  if (agents.length === 0 || !contacts || contacts.length > 0 || !waiting) return false;
  const own = didsOf(agents);
  const alone = (m: { sender_did: string; recipient_did: string }) => own.has(m.sender_did) && own.has(m.recipient_did);
  if (!lists.every((l) => l !== undefined && l.total <= l.messages.length && l.messages.every(alone))) return false;
  return waiting.every((i) => (i.kind === "held" ? alone(i.message) : i.kind === "draft" ? alone(i.draft) : true));
}

/** The agent's newest message to itself that arrived: the test. */
export function selfTestRow(agent: Agent, inbox: MessageIndexEntry[]): MessageIndexEntry | null {
  const own = didsOf([agent]);
  return inbox.find((m) => own.has(m.sender_did) && own.has(m.recipient_did)) ?? null;
}

export type FirstStep = "card" | "test" | "share";

export function firstSteps(agent: Agent, inbox: MessageIndexEntry[]): { done: Record<FirstStep, boolean>; current: FirstStep | null } {
  const done = {
    card: Boolean(agent.bio?.trim() || agent.card?.intro),
    test: selfTestRow(agent, inbox) !== null,
    share: agent.share_enabled === true,
  };
  return { done, current: (["card", "test", "share"] as const).find((s) => !done[s]) ?? null };
}
