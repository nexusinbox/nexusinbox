// The requests a person copies to the AI they already use (docs/54). Each
// names its inbox and message by id, never by a display name, and carries
// no key, code, token, subject or body. Null when what it must name is
// missing: then there is nothing to copy.

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const MCP_DOMAIN = process.env.NEXT_PUBLIC_MCP_RESOURCE_DOMAIN || "mcp.agent-inbox.ai";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const AID = /^aid:ai:[A-Za-z0-9._-]+$/;

/** The connection URL if it is one of ours and carries nothing else; it goes into a shell command. */
export function checkedMcpUrl(value: string | null): string | null {
  if (!value) return null;
  const domain = MCP_DOMAIN.replaceAll(".", "\\.");
  return new RegExp(`^https://[a-z0-9-]+\\.${domain}/mcp$`).test(value) ? value : null;
}

/** For every folder this person opens Claude Code in: its default is one folder only. */
export function mcpAddCommand(url: string): string {
  return `claude mcp add --scope user --transport http nexusinbox ${url}`;
}

export function addRequest(t: Translate, url: string): string {
  return t("aiRequest.add", { command: mcpAddCommand(url) });
}

export function addressRequest(t: Translate, aid: string): string | null {
  return AID.test(aid) ? t("aiRequest.address", { aid }) : null;
}

export function readTestRequest(t: Translate, target: { aid: string; messageId: string }): string | null {
  if (!AID.test(target.aid) || !UUID.test(target.messageId)) return null;
  return `${t("aiRequest.readTest", target)}\n\n${t("aiRequest.common")}`;
}

/** What in the newest messages needs the person (docs/54 P1-1). Reads only. */
export function needsMeRequest(t: Translate, aid: string): string | null {
  if (!AID.test(aid)) return null;
  return [t("aiRequest.target", { aid }), t("aiRequest.needsMe"), t("aiRequest.common")].join("\n\n");
}

/** One draft in answer to one received message (docs/54 P1-2). */
export function draftReplyRequest(t: Translate, target: { aid: string; messageId: string }): string | null {
  if (!AID.test(target.aid) || !UUID.test(target.messageId)) return null;
  return [t("aiRequest.target", target), t("aiRequest.draftReply", target), t("aiRequest.common")].join("\n\n");
}
