"use client";

// Starts the browser-side auto-reply (docs/34 §3 step 3) for each agent whose keys live
// in this browser, so replies go out while the inbox is open. With more
// than one browser, only the one chosen for it runs them (docs/40 §17.6).

import { useStopped } from "../../lib/account/restriction";
import { useEffect, useState } from "react";
import type { Agent } from "../../lib/api/types";
import { autoReplyBrowser, localDeviceDid } from "../../lib/agents/local-device";
import { BrowserAutoReply } from "./BrowserAutoReply";

/** The agent a DID belongs to: its created-with DID or a computer's. */
export function agentForDid(agents: Agent[], did: string | undefined): Agent | undefined {
  if (!did) return undefined;
  return agents.find((a) => a.did === did || a.dids?.includes(did));
}

/** This browser's device of each agent whose keys it holds, by agent DID; null while looking. */
export function useBrowserDevices(agents: Agent[]): Map<string, string> | null {
  const [inBrowser, setInBrowser] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all(agents.map(async (a) => [a.did, await localDeviceDid(a)] as const)).then((pairs) => {
      if (cancelled) return;
      setInBrowser(new Map(pairs.flatMap(([did, local]) => (local ? [[did, local] as const] : []))));
    });
    return () => {
      cancelled = true;
    };
  }, [agents]);
  return inBrowser;
}

/** Whether this browser runs the agent's auto-replies (docs/40 §17.6). */
export function runsHere(inBrowser: Map<string, string> | null, a: Agent): boolean {
  return !!inBrowser && inBrowser.get(a.did) === autoReplyBrowser(a)?.did;
}

/** Runs the replies that go out from this browser; shows nothing (AutoReplyStatus does). */
export function InboxAgentBar({ agents }: { agents: Agent[] }) {
  const inBrowser = useBrowserDevices(agents);
  const stopped = useStopped();
  if (!inBrowser || stopped) return null;
  return agents
    .filter((a) => a.auto_reply && runsHere(inBrowser, a))
    .map((a) => <BrowserAutoReply key={a.did} agent={a} deviceDid={inBrowser.get(a.did) ?? a.did} />);
}
