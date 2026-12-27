import type { AgentCredential, OAuthGrant } from "../api/types";

/** What the person allowed for this agent, through its computers in use; newest first. */
export function usableGrants(grants: OAuthGrant[] | undefined, credentials: AgentCredential[] | undefined, aid: string): OAuthGrant[] {
  const urls = new Set(
    (credentials ?? []).filter((c) => c.aid === aid && c.status === "active" && c.cloud_access && c.cloud_url).map((c) => c.cloud_url),
  );
  return (grants ?? [])
    .filter((g) => g.aid === aid && urls.has(g.resource))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/**
 * The permission given to this app (docs/54 §1), by the name it gave
 * itself, or the one the person picked when that name is not the expected
 * one. An app may add the connection's name: "Claude Code (nexusinbox)".
 * The name only decides what the guide shows, never what an app may do
 * (docs/33 §16).
 */
export function appGrant(usable: OAuthGrant[], app: string, pickedId: string | null = null): OAuthGrant | null {
  return usable.find((g) => isApp(g, app)) ?? usable.find((g) => g.id === pickedId) ?? null;
}

export function isApp(grant: OAuthGrant, app: string): boolean {
  return grant.client_name === app || grant.client_name.startsWith(`${app} (`);
}
