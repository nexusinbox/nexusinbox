// A warning, temporary stop or ban of the signed-in person (docs/51). The
// API refuses what is stopped; this only decides what the screens show.

import { useAuthSessionQuery } from "../api/hooks";
import type { AccountRestriction } from "../api/types";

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

/** The stop or ban that keeps the person from sending; not a warning. */
export function useStopped(): AccountRestriction | null {
  const restriction = useRestriction();
  return restriction && restriction.level !== "warn" ? restriction : null;
}
