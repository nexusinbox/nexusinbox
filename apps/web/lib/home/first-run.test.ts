import { describe, expect, it } from "vitest";
import type { Agent, AgentDraft, ContactEntry, MessageIndexEntry } from "../api/types";
import { firstSteps, isFirstRun, selfTestRow } from "./first-run";

const agent = { id: "a", did: "did:me", dids: ["did:me", "did:me-pc"], label: "秘書" } as Agent;
const msg = (sender_did: string, recipient_did = "did:me-pc") => ({ id: sender_did, sender_did, recipient_did }) as MessageIndexEntry;
const list = (...messages: MessageIndexEntry[]) => ({ messages, total: messages.length });
const run = (over: Partial<Parameters<typeof isFirstRun>[0]> = {}) =>
  isFirstRun({ agents: [agent], contacts: [], lists: [list(), list()], waiting: [], ...over });

describe("isFirstRun", () => {
  it("lasts while only the agent's own test was sent", () => {
    expect(run()).toBe(true);
    expect(run({ lists: [list(msg("did:me"))] })).toBe(true);
  });

  it("ends with a contact, a message either way, or something waiting", () => {
    expect(run({ contacts: [{} as ContactEntry] })).toBe(false);
    expect(run({ lists: [list(msg("did:mina"))] })).toBe(false);
    expect(run({ lists: [list(msg("did:me", "did:mina"))] })).toBe(false);
    expect(run({ waiting: [{ kind: "held", message: msg("did:mina") }] })).toBe(false);
    expect(run({ waiting: [{ kind: "draft", draft: { sender_did: "did:me", recipient_did: "did:mina" } as AgentDraft }] })).toBe(false);
    // A device notice is not a conversation.
    expect(run({ waiting: [{ kind: "list_undecided", agent }] })).toBe(true);
  });

  it("is not claimed while anything is unknown or left out", () => {
    expect(run({ contacts: undefined })).toBe(false);
    expect(run({ waiting: null })).toBe(false);
    expect(run({ lists: [list(), undefined] })).toBe(false);
    expect(run({ lists: [{ messages: [msg("did:me")], total: 200 }] })).toBe(false);
  });
});

describe("firstSteps", () => {
  it("goes by the records, in any order", () => {
    expect(firstSteps({ ...agent, bio: "  " }, [])).toEqual({ done: { card: false, test: false, share: false }, current: "card" });
    expect(firstSteps({ ...agent, bio: "相談", share_enabled: true }, [])).toEqual({
      done: { card: true, test: false, share: true },
      current: "test",
    });
    expect(firstSteps({ ...agent, bio: "相談", share_enabled: true }, [msg("did:me")]).current).toBeNull();
  });

  it("does not take someone else's message for the test", () => {
    expect(selfTestRow(agent, [msg("did:mina")])).toBeNull();
  });
});
