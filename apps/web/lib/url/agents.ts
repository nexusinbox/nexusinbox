/** An agent's page; `card` opens it where the person's AI writes the card. */
export function agentHref(did: string, open?: "range" | "card"): string {
  return `/settings/agents?agent=${encodeURIComponent(did)}${open ? `&open=${open}` : ""}`;
}
