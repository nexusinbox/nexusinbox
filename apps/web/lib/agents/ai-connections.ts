// What the person is told about each AI app's connection (docs/57 P0-2,
// P0-3). Pure functions over what the API returns: the permission, and when
// the computer it goes through was last heard from. Neither says that the
// app can use its tools or that a message could be opened.

import type { AgentCredential, EndedOAuthGrant, OAuthGrant } from "../api/types";
import { CONNECTED_WITHIN_MS, lastContact, parseServerTime } from "./agent-status";

const DAY_MS = 24 * 60 * 60_000;
/** Say that a connection runs out from this long before. */
export const EXPIRY_NOTICE_MS = 7 * DAY_MS;
/** Home speaks of a stopped computer only after this long: laptops sleep. */
export const HOME_SILENT_MS = 30 * 60_000;

/** The computer this app was let in through; null when it cannot be told. */
export function grantComputer(grant: OAuthGrant, credentials: AgentCredential[]): AgentCredential | null {
  return (
    credentials.find((c) =>
      // An API from before docs/57 step 3 names no computer, only its URL.
      grant.credential_id === undefined ? c.cloud_url === grant.resource : c.credential_id === grant.credential_id,
    ) ?? null
  );
}

/** Whole days left, counting a started one; null unless it runs out soon. */
export function daysLeft(grant: OAuthGrant, now: number): number | null {
  const at = parseServerTime(grant.renew_by);
  if (at === null || at - now > EXPIRY_NOTICE_MS) return null;
  return Math.max(0, Math.ceil((at - now) / DAY_MS));
}

export type ConnectionState =
  | { kind: "ok" }
  | { kind: "expiring"; days: number }
  | { kind: "silent"; lastSeenAt: number | null }
  | { kind: "unknownComputer" };

export function connectionState(grant: OAuthGrant, credentials: AgentCredential[], now: number): ConnectionState {
  const computer = grantComputer(grant, credentials);
  if (!computer) return { kind: "unknownComputer" };
  const seen = lastContact(computer);
  if (seen === null || now - seen > CONNECTED_WITHIN_MS) return { kind: "silent", lastSeenAt: seen };
  const days = daysLeft(grant, now);
  return days === null ? { kind: "ok" } : { kind: "expiring", days };
}

export type HomeNotice =
  | { kind: "silent"; key: string; aid: string; apps: string[] }
  | { kind: "expiring"; key: string; aid: string; app: string; days: number; until: number }
  | { kind: "ended"; key: string; aid: string; app: string; reason: EndedOAuthGrant["reason"] };

/** What Home shows: only connections that need the person. */
export function homeNotices(
  grants: OAuthGrant[],
  ended: EndedOAuthGrant[],
  credentials: AgentCredential[] | undefined,
  now: number,
): HomeNotice[] {
  const silent = new Map<string, Extract<HomeNotice, { kind: "silent" }>>();
  const expiring: HomeNotice[] = [];
  for (const grant of grants) {
    const computer = credentials ? grantComputer(grant, credentials) : null;
    const seen = computer ? lastContact(computer) : null;
    if (computer && (seen === null || now - seen >= HOME_SILENT_MS)) {
      const at = silent.get(computer.credential_id);
      if (!at) {
        silent.set(computer.credential_id, {
          kind: "silent",
          key: computer.credential_id,
          aid: grant.aid,
          apps: [grant.client_name],
        });
      } else if (!at.apps.includes(grant.client_name)) at.apps.push(grant.client_name);
    }
    const days = daysLeft(grant, now);
    const until = parseServerTime(grant.renew_by);
    if (days !== null && until !== null) {
      expiring.push({ kind: "expiring", key: grant.id, aid: grant.aid, app: grant.client_name, days, until });
    }
  }
  return [
    ...silent.values(),
    ...expiring,
    ...ended.map((e): HomeNotice => ({ kind: "ended", key: e.id, aid: e.aid, app: e.client_name, reason: e.reason })),
  ];
}
