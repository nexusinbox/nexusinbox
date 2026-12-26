// A warning, temporary stop or ban of the signed-in person (docs/51). The
// API refuses what is stopped; this only decides what the screens show.

import { useAuthSessionQuery } from "../api/hooks";
import type { AccountRestriction } from "../api/types";

/** What a stop rests on (docs/53 §2): a public card, the way of sending, or a legal request. */
export function reasonText(t: (key: string, values?: Record<string, string>) => string, reason: string): string {
  const text = t(`restriction.reason.${reason}`);
  return reason === "sending" || reason === "legal" ? text : t("restriction.reasonCard", { reason: text });
}

/** Set when a sign-in was refused by a ban, for /login to say so. */
export const BANNED_FLAG = "nexusinbox.banned";

/** A temporary stop that has run out while the page was open is over. */
export function inForce(restriction: AccountRestriction | undefined, now = Date.now()): AccountRestriction | null {
  if (!restriction) return null;
  if (restriction.level === "suspend" && restriction.until && Date.parse(restriction.until) <= now) return null;
  return restriction;
}

export function useRestriction(): AccountRestriction | null {
  return inForce(useAuthSessionQuery().data?.restriction);
}

/** The stop or ban that keeps the person from sending; not a warning or a lifted stop. */
export function useStopped(): AccountRestriction | null {
  const restriction = useRestriction();
  return restriction?.level === "suspend" || restriction?.level === "ban" ? restriction : null;
}
