import { describe, expect, it } from "vitest";
import type { AgentCredential, EndedOAuthGrant, OAuthGrant } from "../api/types";
import { connectionState, daysLeft, homeNotices } from "./ai-connections";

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
