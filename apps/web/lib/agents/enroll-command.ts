// The commands a person runs to put an agent's keys in a signer daemon on
// their own machine (docs/19 §3, docs/31). The enrollment secret is never
// part of them: the daemon asks for it, so it stays out of shell history.
// A pairing code may be: it works once, for 10 minutes.

// The signer daemon calls the API directly, not the web's /api proxy.
// NEXT_PUBLIC_DAEMON_API_URL points the commands at another API, for local
// development; production leaves it unset.
const PRODUCTION_API_URL = "https://api.nexusinbox.ai";
const DAEMON_API_URL = process.env.NEXT_PUBLIC_DAEMON_API_URL || PRODUCTION_API_URL;

/**
 * The directory under ~/.nexusinbox that holds one agent's keys and
 * settings, named after the agent: lowercase letters, digits and dashes,
 * at most 32 characters (socket paths inside it must stay short).
 */
export function agentDirName(label: string, aid: string): string {
  const fromLabel = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  if (fromLabel) return fromLabel;
  return "agent-" + aid.replace(/^aid:ai:/, "").slice(-8).toLowerCase();
}

export function daemonEnrollCommand(credentialId: string, dirName: string): string {
  return [
    "nexusinbox-signer --enroll \\",
    `  --credential-id ${credentialId} \\`,
    `  --dir ~/.nexusinbox/${dirName} \\`,
    `  --api-url ${DAEMON_API_URL}`,
  ].join("\n");
}

/** Installing the computer-side programs (docs/32): Homebrew on a Mac. */
export const INSTALL_COMMAND = "brew install nexusinbox/tap/nexusinbox";
/** Release archives, for Linux and anyone without Homebrew. */
export const RELEASES_URL = "https://github.com/nexusinbox/nexusinbox/releases/latest";

/** Pair this machine with an agent and start it, in one command (docs/31). */
export function daemonConnectCommand(pairingCode: string): string {
  const command = `nexusinbox connect ${pairingCode}`;
  return DAEMON_API_URL === PRODUCTION_API_URL ? command : `${command} ${DAEMON_API_URL}`;
}

export function daemonStartCommand(dirName: string): string {
  return `nexusinbox start ~/.nexusinbox/${dirName}`;
}

/**
 * Stops a deleted agent's programs on a computer, for good, and prints the
 * folder its keys are in. Found by the agent's id: the folder is named when
 * connecting and may differ from today's name, or be another agent's.
 * Null for an id that must not go into a shell command.
 */
export function cleanupCommand(aid: string): string | null {
  if (!/^aid:ai:[A-Za-z0-9]+$/.test(aid)) return null;
  return `f=$(grep -lF '${aid}' ~/.nexusinbox/*/agent.env) && d=$(dirname "$f") && { nexusinbox autostart off "$d"; nexusinbox stop "$d"; echo "$d"; }`;
}

/** The folders on a computer, each with its agent's address (help: one deleted earlier). */
export const LIST_FOLDERS_COMMAND = "grep -H AGENT_INBOX_AID ~/.nexusinbox/*/agent.env";

/** Which address the connection added by the guide has, and taking it out. */
export const MCP_CHECK_COMMAND = "claude mcp get nexusinbox";
export const MCP_REMOVE_COMMAND = "claude mcp remove nexusinbox";
