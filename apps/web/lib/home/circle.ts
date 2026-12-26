// Who is on Home's network drawing, and the one thing each of them shows
// (docs/44). Everything here comes from records the page already has: the
// message index, the waiting list and the automatic replies in the audit
// log. Bodies are never opened for it. Pure, so it is unit tested.

import { parseServerTime, type AutoReplyRecord } from "../agents/agent-status";
import type { Agent, ContactEntry, MessageIndexEntry } from "../api/types";
import type { AttentionItem } from "./attention";
import { attentionKey } from "./attention";
import { groupConversations, type Conversation } from "../inbox/conversations";

export type CircleState =
  /** Held for the person, or an AI's draft to them. */
  | { kind: "wait"; why: "held" | "draft"; attentionKey: string }
  /** The AI took a message and has not finished answering. */
  | { kind: "replying" }
  /** An automatic reply went out moments ago. */
  | { kind: "replied"; action: AutoReplyRecord["action"] }
  /** A message came in moments ago. */
  | { kind: "arrived" }
  | { kind: "unread"; n: number }
  /** Answered automatically within a day. */
  | { kind: "done"; action: AutoReplyRecord["action"] }
  | { kind: "quiet" }
  | { kind: "none" };

export type CircleEntry = {
  did: string;
  /** What the server or the sender calls them; a contact's name wins over it. */
  serverLabel: string | null;
  /** The person's agent that last talked with them. */
  ownDid: string | null;
  /** Neither a contact nor one of the person's own agents. */
  unregistered: boolean;
  state: CircleState;
};

/** How long a light travels for something that just happened. */
export const MOMENT_MS = 60_000;
/** A reply claimed longer ago than this may have failed: claim nothing. */
const REPLYING_MS = 2 * 60_000;
const DONE_MS = 24 * 60 * 60_000;
const QUIET_MS = 30 * 24 * 60 * 60_000;

const ORDER: Record<CircleState["kind"], number> = {
  wait: 0,
  replying: 1,
  replied: 2,
  arrived: 3,
  unread: 4,
  done: 5,
  none: 6,
  quiet: 7,
};

/** A message the AI is to answer came in or was taken moments ago. */
export function replyExpected(messages: MessageIndexEntry[], now: number): boolean {
  return messages.some(
    (m) =>
      m.auto_reply_decision != null &&
      m.auto_reply_decision !== "queue_for_human" &&
      !m.auto_reply_sent_at &&
      within(parseServerTime(m.auto_reply_claimed_at ?? m.created_at), now, REPLYING_MS),
  );
}

function repliesInRows(messages: MessageIndexEntry[]): AutoReplyRecord[] {
  return messages
    .filter((m) => m.auto_reply_message_id && m.auto_reply_sent_at)
    .map((m) => ({
      messageId: m.id,
      at: parseServerTime(m.auto_reply_sent_at),
      senderDid: m.sender_did,
      action:
        m.auto_reply_decision === "auto_accept"
          ? "accept"
          : m.auto_reply_decision === "auto_decline"
            ? "decline"
            : "reply",
    }));
}

const within = (at: number | null, now: number, ms: number) => at !== null && now - at < ms;

export function buildCircle(input: {
  agents: Agent[];
  /** Only this agent's people; null for all agents. */
  as: string | null;
  contacts: ContactEntry[];
  /** Newest first, as listed; `complete` when nothing older was left out. */
  inbox: { messages: MessageIndexEntry[]; complete: boolean };
  sent: { messages: MessageIndexEntry[]; complete: boolean };
  waiting: AttentionItem[];
  replies: AutoReplyRecord[];
  now: number;
}): CircleEntry[] {
  const { agents, as, contacts, inbox, sent, waiting, replies, now } = input;
  const ownDids = new Set(agents.flatMap((a) => [a.did, ...(a.dids ?? [])]));
  const contactDids = new Set(contacts.map((c) => c.did));

  // Newest conversation first, so the first one seen names the own agent.
  const talks = new Map<string, Conversation[]>();
  const all = groupConversations([...inbox.messages, ...sent.messages], agents);
  for (const c of all) {
    if (as && c.ownAgent?.did !== as) continue;
    talks.set(c.counterpartDid, [...(talks.get(c.counterpartDid) ?? []), c]);
  }

  const waits = new Map<string, { state: CircleState; label: string | null; ownDid: string }>();
  for (const item of waiting) {
    // What looks like spam stays in the list and out of the drawing.
    if (item.kind === "held" && !item.message.ai_category?.startsWith("spam")) {
      const m = item.message;
      if (!waits.has(m.sender_did))
        waits.set(m.sender_did, {
          state: { kind: "wait", why: "held", attentionKey: attentionKey(item) },
          label: m.sender_label,
          ownDid: m.recipient_did,
        });
    } else if (item.kind === "draft") {
      const d = item.draft;
      if (!waits.has(d.recipient_did))
        waits.set(d.recipient_did, {
          state: { kind: "wait", why: "draft", attentionKey: attentionKey(item) },
          label: d.recipient_label,
          ownDid: d.sender_did,
        });
    }
  }

  const lastReply = new Map<string, AutoReplyRecord>();
  // The rows know of a reply before the audit log is read again.
  for (const r of [...replies, ...repliesInRows(inbox.messages)]) {
    if (r.at !== null && r.at > (lastReply.get(r.senderDid)?.at ?? 0)) lastReply.set(r.senderDid, r);
  }

  // "Quiet" needs lists that reach back far enough to know.
  const reaches = (list: { messages: MessageIndexEntry[]; complete: boolean }) =>
    list.complete ||
    list.messages.some((m) => {
      const at = parseServerTime(m.created_at);
      return at !== null && now - at >= QUIET_MS;
    });
  const canSayQuiet = reaches(inbox) && reaches(sent);

  const stateOf = (did: string, since: number | null): CircleState => {
    const wait = waits.get(did);
    if (wait) return wait.state;
    const mine = talks.get(did) ?? [];
    const received = mine.flatMap((c) => c.messages.filter((m) => !m.mine).map((m) => m.entry));
    if (
      received.some(
        (m) => m.auto_reply_claimed_at && !m.auto_reply_sent_at && within(parseServerTime(m.auto_reply_claimed_at), now, REPLYING_MS),
      )
    )
      return { kind: "replying" };
    const reply = lastReply.get(did);
    if (reply && within(reply.at, now, MOMENT_MS)) return { kind: "replied", action: reply.action };
    const newest = received.reduce<number | null>((max, m) => {
      const at = parseServerTime(m.created_at);
      return at !== null && (max === null || at > max) ? at : max;
    }, null);
    // Read after the AI answered it or not, an answered message is done.
    const answered = reply?.at != null && (newest === null || reply.at >= newest);
    const unread = mine.reduce((n, c) => n + c.unread, 0);
    if (!answered && unread > 0) return within(newest, now, MOMENT_MS) ? { kind: "arrived" } : { kind: "unread", n: unread };
    if (reply && answered && within(reply.at, now, DONE_MS)) return { kind: "done", action: reply.action };
    if (unread > 0) return { kind: "unread", n: unread };
    const last = mine.length > 0 ? parseServerTime(mine[0].latest.entry.created_at) : since;
    if (canSayQuiet && last !== null && now - last >= QUIET_MS) return { kind: "quiet" };
    return { kind: "none" };
  };

  const labelOf = (did: string): string | null => {
    for (const c of talks.get(did) ?? [])
      for (const m of [...c.messages].reverse()) {
        const label = m.mine ? m.entry.recipient_label : m.entry.sender_label;
        if (label) return label;
      }
    return waits.get(did)?.label ?? null;
  };

  const entries: CircleEntry[] = [];
  const add = (did: string, since: number | null) => {
    if (entries.some((e) => e.did === did)) return;
    entries.push({
      did,
      serverLabel: labelOf(did),
      ownDid: talks.get(did)?.[0]?.ownAgent?.did ?? waits.get(did)?.ownDid ?? null,
      unregistered: !contactDids.has(did) && !ownDids.has(did),
      state: stateOf(did, since),
    });
  };

  for (const c of contacts) if (c.readable) add(c.did, parseServerTime(c.created_at));
  for (const did of waits.keys()) add(did, null);
  // With contacts, only those who need a look join them; without, everyone who wrote.
  for (const [did, list] of talks) {
    if (!list.some((c) => c.latestReceived)) continue;
    if (contacts.length === 0) add(did, null);
    else if (!contactDids.has(did) && !ownDids.has(did) && stateOf(did, null).kind !== "none" && stateOf(did, null).kind !== "quiet")
      add(did, null);
  }

  return entries
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => ORDER[a.entry.state.kind] - ORDER[b.entry.state.kind] || a.i - b.i)
    .map((x) => x.entry);
}
