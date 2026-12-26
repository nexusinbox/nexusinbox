// The conversations screen's 「自動返信」 status (docs/49): for each agent,
// whether replies go out right now and from where. A computer that went
// quiet is never shown as on. Pure, unit tested.

import type { Agent, AgentCredential } from "../api/types";
import { computerStatus } from "./agent-status";
import { autoReplyBrowser } from "./local-device";

export type AutoReplyState =
  /** This browser replies while Home or the conversations are open. */
  | { kind: "here" }
  /** On a computer heard from just now. */
  | { kind: "computer"; name: string }
  /** Another browser of the person does; whether it is open is not known. */
  | { kind: "elsewhere"; name: string | null }
  /** Set to reply, but the computer is not running. */
  | { kind: "stopped" }
  /** Not looked up yet, or the lookup failed. */
  | { kind: "unknown" }
  | { kind: "off" };

export function autoReplyState(
  agent: Agent,
  input: {
    /** This browser's device of each agent, by agent DID; null while looking. */
    inBrowser: Map<string, string> | null;
    credentials: AgentCredential[] | null;
    now: number;
  },
): AutoReplyState {
  if (!agent.auto_reply) return { kind: "off" };
  if (!input.inBrowser) return { kind: "unknown" };
  const browser = autoReplyBrowser(agent);
  if (browser) {
    return input.inBrowser.get(agent.did) === browser.did
      ? { kind: "here" }
      : { kind: "elsewhere", name: browser.label ?? null };
  }
  if (!input.credentials) return { kind: "unknown" };
  const computer = computerStatus(input.credentials, agent.aid, input.now);
  return computer.kind === "connected" ? { kind: "computer", name: computer.device } : { kind: "stopped" };
}

/** All agents in one word; null when none is set to reply. */
export function autoReplySummary(states: AutoReplyState[]): "on" | "stopped" | "unknown" | null {
  const set = states.filter((s) => s.kind !== "off");
  if (set.length === 0) return null;
  // One that stopped is worth a look even while the others reply.
  if (set.some((s) => s.kind === "stopped")) return "stopped";
  return set.some((s) => s.kind === "here" || s.kind === "computer") ? "on" : "unknown";
}
