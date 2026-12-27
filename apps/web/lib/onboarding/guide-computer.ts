import { CONNECTED_WITHIN_MS, parseServerTime } from "../agents/agent-status";
import type { AgentCredential } from "../api/types";

/** The computers that hold this agent's keys, the last one connected first. */
export function agentComputers(credentials: AgentCredential[] | undefined, aid: string): AgentCredential[] {
  const since = (c: AgentCredential) => parseServerTime(c.activated_at) ?? 0;
  return (credentials ?? [])
    .filter((c) => c.aid === aid && c.status === "active" && c.key_holder === "signer_daemon")
    .sort((a, b) => since(b) - since(a) || a.credential_id.localeCompare(b.credential_id));
}

/**
 * The one computer the guide is about (docs/54). The kept one stays while it
 * is in use: with several running, "heard from last" changes every few
 * seconds. Else the last one connected, one that is running first.
 */
export function guideComputer(computers: AgentCredential[], keptId: string | null, now: number): AgentCredential | null {
  const running = (c: AgentCredential) => now - (parseServerTime(c.last_used_at) ?? parseServerTime(c.activated_at) ?? 0) <= CONNECTED_WITHIN_MS;
  return computers.find((c) => c.credential_id === keptId) ?? computers.find(running) ?? computers[0] ?? null;
}
