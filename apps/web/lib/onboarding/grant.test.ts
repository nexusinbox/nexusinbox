import { describe, expect, it } from "vitest";
import type { AgentCredential, OAuthGrant } from "../api/types";
import { appGrant, usableGrants } from "./grant";

const URL = "https://a.mcp.agent-inbox.ai/mcp";
const aid = "aid:ai:1";
const computer = (over: Partial<AgentCredential> = {}) => ({ aid, status: "active", cloud_access: true, cloud_url: URL, ...over }) as AgentCredential;
const grant = (over: Partial<OAuthGrant> = {}) => ({ id: "g", aid, resource: URL, client_name: "Claude Code (nexusinbox)", created_at: "2026-12-01", ...over }) as OAuthGrant;
const find = (g: Partial<OAuthGrant>, c: Partial<AgentCredential> = {}) => appGrant(usableGrants([grant(g)], [computer(c)], aid), "Claude Code")?.id ?? null;

describe("appGrant", () => {
  it("takes the app's own permission, with or without the connection's name", () => {
    expect(find({})).toBe("g");
    expect(find({ client_name: "Claude Code" })).toBe("g");
  });

  it("does not take another app, agent or computer for it", () => {
    expect(find({ client_name: "Muse" })).toBeNull();
    expect(find({ client_name: "Claude" })).toBeNull();
    expect(find({ client_name: "Claude Codex" })).toBeNull();
    expect(find({ aid: "aid:ai:2" })).toBeNull();
    expect(find({ resource: "https://b.mcp.agent-inbox.ai/mcp" })).toBeNull();
    expect(find({}, { status: "revoked" })).toBeNull();
    expect(find({}, { cloud_access: false })).toBeNull();
    expect(find({}, { aid: "aid:ai:2" })).toBeNull();
    expect(appGrant(usableGrants([grant()], undefined, aid), "Claude Code")).toBeNull();
  });

  it("takes the newest of several", () => {
    const both = [grant({ id: "old", created_at: "2026-11-01" }), grant({ id: "new" })];
    expect(appGrant(usableGrants(both, [computer()], aid), "Claude Code")?.id).toBe("new");
  });

  it("takes the one the person picked, but only while it is usable", () => {
    const other = grant({ client_name: "Renamed" });
    expect(appGrant(usableGrants([other], [computer()], aid), "Claude Code", "g")?.id).toBe("g");
    expect(appGrant(usableGrants([other], [computer({ status: "revoked" })], aid), "Claude Code", "g")).toBeNull();
  });
});
