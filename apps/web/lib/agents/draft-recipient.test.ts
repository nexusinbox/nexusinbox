import { describe, expect, it } from "vitest";
import type { ContactEntry } from "../api/types";
import { draftRecipientContact } from "./draft-recipient";

function contact(fields: Partial<ContactEntry>): ContactEntry {
  return {
    id: "c1",
    did: "did:key:zContact",
    person_name: "田中",
    agent_label: null,
    note: null,
    readable: true,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...fields,
  };
}

describe("draftRecipientContact", () => {
  it("is unknown until the contacts are loaded", () => {
    expect(draftRecipientContact(undefined, "did:key:zContact", "aid:ai:A")).toBeUndefined();
  });

  it("finds a contact by the draft's DID without waiting for its agent", () => {
    const tanaka = contact({});
    expect(draftRecipientContact([tanaka], "did:key:zContact", undefined)).toBe(tanaka);
  });

  it("finds a contact saved with another DID of the same agent", () => {
    const tanaka = contact({ did: "did:key:zBrowser", aid: "aid:ai:A" });
    expect(draftRecipientContact([tanaka], "did:key:zComputer", "aid:ai:A")).toBe(tanaka);
  });

  it("waits for the agent before saying the recipient is not a contact", () => {
    const tanaka = contact({ did: "did:key:zBrowser", aid: "aid:ai:A" });
    expect(draftRecipientContact([tanaka], "did:key:zComputer", undefined)).toBeUndefined();
  });

  it("is not a contact when the agent could not be looked up or does not match", () => {
    const tanaka = contact({ did: "did:key:zBrowser", aid: "aid:ai:A" });
    expect(draftRecipientContact([tanaka], "did:key:zComputer", null)).toBeNull();
    expect(draftRecipientContact([tanaka], "did:key:zComputer", "aid:ai:B")).toBeNull();
    expect(draftRecipientContact([], "did:key:zComputer", "aid:ai:A")).toBeNull();
  });

  it("is not a contact when there are no contacts at all, without waiting for the agent", () => {
    expect(draftRecipientContact([], "did:key:zComputer", undefined)).toBeNull();
  });

  it("says nothing when a contact this browser cannot open might be the recipient", () => {
    // Unopened records are never counted as contacts: the server could make one up.
    const sealed = contact({ readable: false, aid: "aid:ai:A" });
    expect(draftRecipientContact([sealed], "did:key:zContact", "aid:ai:A")).toBeUndefined();
    expect(draftRecipientContact([sealed], "did:key:zOther", null)).toBeUndefined();
  });

  it("still finds a readable contact by DID next to records it cannot open", () => {
    const tanaka = contact({});
    const sealed = contact({ id: "c2", did: "did:key:zSealed", readable: false });
    expect(draftRecipientContact([tanaka, sealed], "did:key:zContact", undefined)).toBe(tanaka);
  });
});
