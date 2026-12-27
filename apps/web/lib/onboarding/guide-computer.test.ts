import { describe, expect, it } from "vitest";
import type { AgentCredential, OAuthGrant } from "../api/types";
import { appGrant, usableGrants } from "./grant";
import { agentComputers, guideComputer } from "./guide-computer";

const aid = "aid:ai:1";
const NOW = Date.parse("2026-12-27T12:00:00Z");
const pc = (id: string, activated: string, used: string, over: Partial<AgentCredential> = {}) =>
  ({
    credential_id: id,
    aid,
    status: "active",
    key_holder: "signer_daemon",
    activated_at: activated,
    last_used_at: used,
    cloud_access: true,
    cloud_url: `https://${id}.mcp.agent-inbox.ai/mcp`,
    ...over,
  }) as AgentCredential;
const A = pc("a", "2026-12-01T00:00:00Z", "2026-12-27T11:59:59Z");
const B = pc("b", "2026-12-27T11:00:00Z", "2026-12-27T11:59:40Z");
const grant = (id: string) =>
  ({ id: `g-${id}`, aid, resource: `https://${id}.mcp.agent-inbox.ai/mcp`, client_name: "Claude Code (nexusinbox)", created_at: "2026-12-01" }) as OAuthGrant;
const pick = (all: AgentCredential[], kept: string | null = null) => guideComputer(agentComputers(all, aid), kept, NOW)?.credential_id ?? null;

describe("guideComputer", () => {
  it("starts with the last one connected, not the last one heard from", () => {
    expect(pick([A, B])).toBe("b");
    expect(pick([{ ...B, last_used_at: "2026-12-27T10:00:00Z" }, A])).toBe("a");
  });

  it("keeps its computer while it is in use", () => {
    expect(pick([A, B], "a")).toBe("a");
    expect(pick([{ ...A, last_used_at: "2026-12-26T00:00:00Z" }, B], "a")).toBe("a");
    expect(pick([{ ...A, status: "revoked" }, B], "a")).toBe("b");
  });

  it("has none in a browser only, or for another agent", () => {
    expect(pick([])).toBeNull();
    expect(pick([{ ...A, key_holder: "web_keystore" }, { ...B, aid: "aid:ai:2" }])).toBeNull();
  });

  it("counts only a permission given through that computer", () => {
    const found = (grants: OAuthGrant[], c: AgentCredential) => appGrant(usableGrants(grants, [c], aid), "Claude Code")?.id ?? null;
    expect(found([grant("a")], B)).toBeNull();
    expect(found([grant("a"), grant("b")], B)).toBe("g-b");
    expect(found([grant("a")], A)).toBe("g-a");
  });
});
