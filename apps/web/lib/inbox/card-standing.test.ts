import { conversationRequests, type RequestMessage } from "@nexusinbox/core/request-state";
import { describe, expect, it } from "vitest";
import { cardStandings } from "./card-standing";

const slot = { start: "2027-01-02T13:15:00Z", end: "2027-01-02T13:45:00Z" };
const message = (id: string, mine: boolean, action: string, reply_to: string | null, verified = true) =>
  ({
    id,
    at: `2026-12-26T12:0${id.slice(1)}:00Z`,
    mine,
    verified,
    protocol: {
      id: `P${id.slice(1)}`,
      type: "schedule_negotiation",
      action,
      reply_to,
      payload: action === "propose" ? { event_title: "x", candidates: [slot] } : { selected_candidate: slot },
    },
    auto_reply: null,
  }) as RequestMessage;
const standing = (messages: RequestMessage[], loading = false) =>
  cardStandings(conversationRequests(messages, "2026-12-26T12:30:00Z"), loading);

describe("cardStandings", () => {
  it("settles only an answer that matches its request", () => {
    expect(standing([message("m1", true, "propose", null), message("m2", false, "accept", "P1")]).get("m2")).toBe("agreed");
  });
  it("does not settle an answer whose request is not here", () => {
    expect(standing([message("m2", false, "accept", "P1")]).get("m2")).toBe("missing_original");
  });
  it("says nothing while messages are still being read", () => {
    expect(standing([message("m2", false, "accept", "P1")], true).get("m2")).toBeUndefined();
  });
  it("says nothing for a message that was not verified", () => {
    const out = standing([message("m1", true, "propose", null), message("m2", false, "accept", "P1", false)]);
    expect(out.get("m2")).toBeUndefined();
    expect(out.get("m1")).toBe("waiting_for_them");
  });
  it("shows contradicting answers as such", () => {
    const out = standing([
      message("m1", true, "propose", null),
      message("m2", false, "accept", "P1"),
      message("m3", false, "decline", "P1"),
    ]);
    expect(out.get("m2")).toBe("conflict");
  });
});
