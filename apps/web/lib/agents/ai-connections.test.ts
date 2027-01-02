import { describe, expect, it } from "vitest";
import type { AgentCredential, EndedOAuthGrant, OAuthGrant } from "../api/types";
import { connectionState, daysLeft, homeNotices, NOTHING_SEEN, trackRecovery } from "./ai-connections";

const NOW = Date.parse("2027-01-02T00:00:00Z");
const DAY = 86_400_000;
const at = (ms: number) => new Date(NOW + ms).toISOString();
const grant = (over: Partial<OAuthGrant> = {}) =>
  ({ id: "g", aid: "aid:1", resource: "https://a/mcp", credential_id: "c1", client_name: "Muse", renew_by: at(20 * DAY), ...over }) as OAuthGrant;
const computer = (agoMs: number, over: Partial<AgentCredential> = {}) =>
  ({ credential_id: "c1", aid: "aid:1", label: "MacBook", status: "active", last_used_at: at(-agoMs), ...over }) as AgentCredential;

describe("connectionState", () => {
  it("warns from seven days before, and not a moment earlier", () => {
    expect(daysLeft(grant({ renew_by: at(7 * DAY + 1) }), NOW)).toBeNull();
    expect(daysLeft(grant({ renew_by: at(7 * DAY) }), NOW)).toBe(7);
    expect(daysLeft(grant({ renew_by: at(4 * DAY + 1) }), NOW)).toBe(5);
    expect(daysLeft(grant({ renew_by: at(1) }), NOW)).toBe(1);
    expect(daysLeft(grant({ renew_by: at(-1) }), NOW)).toBe(0);
    // Postgres text; and an older API that does not say.
    expect(daysLeft(grant({ renew_by: "2027-01-04 00:00:00.123456+00" }), NOW)).toBe(3);
    expect(daysLeft(grant({ renew_by: undefined }), NOW)).toBeNull();
  });

  it("looks at the app's own computer, not at another one that runs", () => {
    const other = computer(0, { credential_id: "c2" });
    expect(connectionState(grant(), [other, computer(3 * 60_000)], NOW)).toEqual({ kind: "silent", lastSeenAt: NOW - 3 * 60_000 });
    expect(connectionState(grant(), [computer(60_000)], NOW)).toEqual({ kind: "ok" });
    expect(connectionState(grant(), [other], NOW)).toEqual({ kind: "unknownComputer" });
    expect(connectionState(grant({ credential_id: null }), [other], NOW)).toEqual({ kind: "unknownComputer" });
    expect(connectionState(grant({ credential_id: undefined }), [computer(0, { cloud_url: "https://a/mcp" })], NOW)).toEqual({ kind: "ok" });
  });

  it("is not usable while the computer runs but AI apps cannot reach it", () => {
    const serving = (v: string | null | undefined) => connectionState(grant(), [computer(0, { cloud_serving_at: v })], NOW);
    expect(serving(at(-3 * 60_000))).toEqual({ kind: "unreachable" });
    expect(serving(null)).toEqual({ kind: "unreachable" });
    expect(serving(at(-2 * 60_000))).toEqual({ kind: "ok" });
    // An older API that does not say.
    expect(serving(undefined)).toEqual({ kind: "ok" });
    // A stopped computer is the thing to say first.
    expect(connectionState(grant(), [computer(3 * 60_000, { cloud_serving_at: null })], NOW).kind).toBe("silent");
  });
});

describe("homeNotices", () => {
  it("says nothing when all is well, or for a short sleep", () => {
    expect(homeNotices([grant()], [], [computer(0)], NOW)).toEqual([]);
    expect(homeNotices([grant()], [], [computer(30 * 60_000 - 1)], NOW)).toEqual([]);
    expect(homeNotices([grant()], [], undefined, NOW)).toEqual([]);
  });

  it("names a stopped computer once, for all its apps", () => {
    const grants = [grant(), grant({ id: "g2", client_name: "Claude" })];
    expect(homeNotices(grants, [], [computer(30 * 60_000)], NOW)).toEqual([
      { kind: "silent", key: "c1", aid: "aid:1", apps: ["Muse", "Claude"] },
    ]);
  });

  it("tells of a connection running out, and of one that ended", () => {
    const ended = [{ id: "e", aid: "aid:1", client_name: "Claude", reason: "idle" }] as EndedOAuthGrant[];
    const kinds = homeNotices([grant({ renew_by: at(DAY) })], ended, [computer(0)], NOW).map((n) => n.kind);
    expect(kinds).toEqual(["expiring", "ended"]);
  });
});

describe("trackRecovery", () => {
  const silent = [computer(3 * 60_000, { cloud_serving_at: at(-3 * 60_000) })];

  it("says a computer is back only once AI apps can reach it", () => {
    let seen = trackRecovery(NOTHING_SEEN, [grant()], [], silent, NOW);
    expect(seen).toMatchObject({ silent: ["g"], fixed: {} });
    seen = trackRecovery(seen, [grant()], [], [computer(0, { cloud_serving_at: at(-3 * 60_000) })], NOW);
    expect(seen).toMatchObject({ silent: ["g"], fixed: {} });
    seen = trackRecovery(seen, [grant()], [], [computer(0, { cloud_serving_at: at(0) })], NOW);
    expect(seen).toMatchObject({ silent: [], fixed: { g: "computer" } });
    // Stopped again: no longer fixed.
    expect(trackRecovery(seen, [grant()], [], silent, NOW)).toMatchObject({ silent: ["g"], fixed: {} });
  });

  it("knows the app that came back, also under a new id, and no other", () => {
    const ended = [{ id: "e", aid: "aid:1", client_name: "Muse", reason: "idle" }] as EndedOAuthGrant[];
    const running = [computer(0)];
    const other = grant({ id: "g2", client_name: "Claude" });
    let seen = trackRecovery(NOTHING_SEEN, [other], ended, running, NOW);
    expect(seen.fixed).toEqual({});
    seen = trackRecovery(seen, [other, grant({ id: "new" })], [], running, NOW);
    expect(seen.fixed).toEqual({ new: "reconnected" });
  });

  it("says nothing of connections that were fine all along", () => {
    expect(trackRecovery(NOTHING_SEEN, [grant()], [], [computer(0)], NOW)).toBe(NOTHING_SEEN);
  });
});
