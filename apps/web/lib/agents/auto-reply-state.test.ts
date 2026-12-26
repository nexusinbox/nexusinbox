import { describe, expect, it } from "vitest";
import type { Agent, AgentCredential } from "../api/types";
import { autoReplyState, autoReplySummary } from "./auto-reply-state";

const now = Date.parse("2026-12-26T12:00:00Z");
const agent = (over: Record<string, unknown> = {}) =>
  ({ did: "did:key:zA", aid: "aid:ai:A", label: "A", auto_reply: true, devices: [], ...over }) as unknown as Agent;
const computer = (secondsAgo: number) =>
  ({
    credential_id: "c1",
    aid: "aid:ai:A",
    label: "MacBook",
    status: "active",
    key_holder: "signer_daemon",
    last_used_at: new Date(now - secondsAgo * 1000).toISOString(),
  }) as unknown as AgentCredential;

describe("autoReplyState", () => {
  it("is off when the agent does not reply, unknown while looking", () => {
    expect(autoReplyState(agent({ auto_reply: false }), { inBrowser: null, credentials: null, now })).toEqual({ kind: "off" });
    expect(autoReplyState(agent(), { inBrowser: null, credentials: null, now })).toEqual({ kind: "unknown" });
  });

  it("follows the agent's auto-reply browser when it has one", () => {
    const a = agent({ devices: [{ kind: "browser", did: "did:key:zB", label: "Safari" }] });
    const state = (local: string) =>
      autoReplyState(a, { inBrowser: new Map([[a.did, local]]), credentials: [], now });
    expect(state("did:key:zB")).toEqual({ kind: "here" });
    expect(state("did:key:zOther")).toEqual({ kind: "elsewhere", name: "Safari" });
  });

  it("never shows a quiet computer as on", () => {
    const at = (s: number) => autoReplyState(agent(), { inBrowser: new Map(), credentials: [computer(s)], now });
    expect(at(30)).toEqual({ kind: "computer", name: "MacBook" });
    expect(at(3600)).toEqual({ kind: "stopped" });
    expect(autoReplyState(agent(), { inBrowser: new Map(), credentials: null, now })).toEqual({ kind: "unknown" });
  });
});

describe("autoReplySummary", () => {
  it("says stopped if any stopped, on if one runs, nothing if none is set", () => {
    expect(autoReplySummary([{ kind: "off" }])).toBeNull();
    expect(autoReplySummary([{ kind: "here" }, { kind: "off" }])).toBe("on");
    expect(autoReplySummary([{ kind: "here" }, { kind: "stopped" }])).toBe("stopped");
    expect(autoReplySummary([{ kind: "elsewhere", name: null }])).toBe("unknown");
  });
});
