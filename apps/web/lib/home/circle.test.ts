import { describe, expect, it } from "vitest";
import type { AutoReplyRecord } from "../agents/agent-status";
import type { Agent, AgentDraft, ContactEntry, MessageIndexEntry } from "../api/types";
import { buildCircle, replyExpected } from "./circle";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const DAY = 24 * 60;

const agent = { id: "a", aid: "aid:me", did: "did:me", dids: ["did:me", "did:me-pc"], label: "秘書" } as Agent;
const contact = (did: string, created = ago(60 * DAY)) =>
  ({ id: did, did, person_name: did, agent_label: null, note: null, readable: true, created_at: created, updated_at: created }) as ContactEntry;
let id = 0;
const msg = (over: Partial<MessageIndexEntry>): MessageIndexEntry =>
  ({
    id: `m${id++}`,
    sender_did: "did:mina",
    sender_label: "ミナ",
    recipient_did: "did:me",
    recipient_label: null,
    thread_id: null,
    subject_encrypted: "",
    status: "read",
    priority: "normal",
    ai_category: null,
    created_at: ago(300),
    trust_score: 0.9,
    folder: "inbox",
    starred: false,
    ...over,
  }) as MessageIndexEntry;
const reply = (minutes: number, senderDid = "did:mina"): AutoReplyRecord => ({
  messageId: "m",
  at: NOW - minutes * 60_000,
  senderDid,
  action: "accept",
});
const build = (over: Partial<Parameters<typeof buildCircle>[0]>) =>
  buildCircle({
    agents: [agent],
    as: null,
    contacts: [contact("did:mina")],
    inbox: { messages: [], complete: true },
    sent: { messages: [], complete: true },
    waiting: [],
    replies: [],
    now: NOW,
    ...over,
  });
const inbox = (...messages: MessageIndexEntry[]) => ({ messages, complete: true });
const kinds = (over: Partial<Parameters<typeof buildCircle>[0]>) => build(over).map((e) => e.state.kind);

describe("buildCircle", () => {
  it("shows the AI at work only while it really is", () => {
    expect(kinds({ inbox: inbox(msg({ auto_reply_claimed_at: ago(1) })) })).toEqual(["replying"]);
    // Claimed long ago and never confirmed: it may have failed.
    expect(kinds({ inbox: inbox(msg({ auto_reply_claimed_at: ago(10) })) })).toEqual(["none"]);
    expect(kinds({ inbox: inbox(msg({ created_at: ago(2) })), replies: [reply(0.5)] })).toEqual(["replied"]);
  });

  it("turns an answered message green for a day, read or not", () => {
    const answered = inbox(msg({ status: "unread", created_at: ago(121) }));
    expect(kinds({ inbox: answered, replies: [reply(120)] })).toEqual(["done"]);
    expect(kinds({ inbox: answered, replies: [reply(2 * DAY)] })).toEqual(["unread"]);
    // A newer message after the answer is unread again.
    expect(kinds({ inbox: inbox(msg({ status: "unread", created_at: ago(30) })), replies: [reply(120)] })).toEqual(["unread"]);
  });

  it("takes a reply from the row before the audit log has it", () => {
    const sent = msg({
      created_at: ago(1),
      auto_reply_decision: "auto_accept",
      auto_reply_claimed_at: ago(0.5),
      auto_reply_sent_at: ago(0.2),
      auto_reply_message_id: "r",
    });
    expect(kinds({ inbox: inbox(sent) })).toEqual(["replied"]);
    expect(replyExpected([sent], NOW)).toBe(false);
    // Handled without an answer: nothing was sent.
    expect(kinds({ inbox: inbox({ ...sent, auto_reply_message_id: undefined }) })).toEqual(["none"]);
  });

  it("looks again only while a reply may be on its way", () => {
    const due = msg({ created_at: ago(1), auto_reply_decision: "auto_accept" });
    expect(replyExpected([due], NOW)).toBe(true);
    expect(replyExpected([{ ...due, created_at: ago(10) }], NOW)).toBe(false);
    expect(replyExpected([{ ...due, auto_reply_decision: "queue_for_human" }], NOW)).toBe(false);
  });

  it("tells a message that just came in from an older unread one", () => {
    expect(kinds({ inbox: inbox(msg({ status: "unread", created_at: ago(0.5) })) })).toEqual(["arrived"]);
    expect(build({ inbox: inbox(msg({ status: "unread" }), msg({ status: "unread" })) })[0].state).toEqual({ kind: "unread", n: 2 });
  });

  it("puts what waits for the person first, over anything else", () => {
    const draft = { id: "d1", sender_did: "did:me", recipient_did: "did:mina", recipient_label: "ミナ" } as AgentDraft;
    const held = msg({ sender_did: "did:new", sender_label: "ケン", folder: "pending_approval" });
    const entries = build({
      contacts: [contact("did:old"), contact("did:mina")],
      inbox: inbox(msg({ status: "unread" })),
      waiting: [
        { kind: "draft", draft },
        { kind: "held", message: held },
      ],
    });
    expect(entries.map((e) => [e.did, e.state.kind, e.unregistered])).toEqual([
      ["did:mina", "wait", false],
      ["did:new", "wait", true],
      ["did:old", "quiet", false],
    ]);
  });

  it("keeps suspected spam out of the drawing", () => {
    const spam = msg({ sender_did: "did:spam", ai_category: "spam_burst", folder: "pending_approval" });
    expect(build({ contacts: [], waiting: [{ kind: "held", message: spam }] })).toEqual([]);
  });

  it("calls someone quiet only when the lists reach back far enough", () => {
    expect(kinds({})).toEqual(["quiet"]);
    expect(kinds({ contacts: [contact("did:mina", ago(DAY))] })).toEqual(["none"]);
    expect(kinds({ inbox: { messages: [msg({ sender_did: "did:x" })], complete: false } })).toEqual(["none"]);
  });

  it("adds people outside the contacts only when they need a look", () => {
    const messages = inbox(
      msg({ sender_did: "did:read" }),
      msg({ sender_did: "did:unread", status: "unread" }),
    );
    expect(build({ inbox: messages }).map((e) => e.did)).toEqual(["did:unread", "did:mina"]);
    expect(build({ contacts: [], inbox: messages }).map((e) => e.did).sort()).toEqual(["did:read", "did:unread"]);
  });

  it("does not call the person's own agent unregistered, and narrows to one agent", () => {
    const other = { ...agent, id: "b", aid: "aid:b", did: "did:b", dids: ["did:b"] } as Agent;
    const messages = inbox(msg({ sender_did: "did:me-pc" }), msg({ sender_did: "did:x", recipient_did: "did:b" }));
    const all = build({ agents: [agent, other], contacts: [], inbox: messages });
    expect(all.find((e) => e.did === "did:me")?.unregistered).toBe(false);
    expect(build({ agents: [agent, other], as: "did:b", contacts: [], inbox: messages }).map((e) => e.did)).toEqual(["did:x"]);
  });
});
