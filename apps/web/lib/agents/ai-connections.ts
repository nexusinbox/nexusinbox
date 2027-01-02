// What the person is told about each AI app's connection (docs/57 P0-2,
// P0-3). Pure functions over what the API returns: the permission, and when
// the computer it goes through was last heard from. Neither says that the
// app can use its tools or that a message could be opened.

import type { AgentCredential, EndedOAuthGrant, OAuthGrant } from "../api/types";
import { CONNECTED_WITHIN_MS, lastContact, parseServerTime, SERVING_WITHIN_MS } from "./agent-status";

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
  /** The computer runs, but AI apps cannot reach it: getting ready, or stuck. */
  | { kind: "unreachable" }
  | { kind: "unknownComputer" };

export function connectionState(grant: OAuthGrant, credentials: AgentCredential[], now: number): ConnectionState {
  const computer = grantComputer(grant, credentials);
  if (!computer) return { kind: "unknownComputer" };
  const seen = lastContact(computer);
  if (seen === null || now - seen > CONNECTED_WITHIN_MS) return { kind: "silent", lastSeenAt: seen };
  if (!serves(computer, now)) return { kind: "unreachable" };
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

/**
 * What was seen to be wrong while the page was open, so that it can say when
 * it is fixed (docs/57 P1). Kept in memory only.
 */
export type Recovery = {
  /** Grants whose computer was silent and does not serve AI apps again yet. */
  silent: string[];
  /** Apps whose connection had ended. */
  ended: string[];
  fixed: Record<string, "computer" | "reconnected">;
};
export const NOTHING_SEEN: Recovery = { silent: [], ended: [], fixed: {} };

/** The next state; the same object when nothing changed. */
export function trackRecovery(
  before: Recovery,
  grants: OAuthGrant[],
  ended: EndedOAuthGrant[],
  credentials: AgentCredential[],
  now: number,
): Recovery {
  const silent = new Set(before.silent);
  const gone = new Set([...before.ended, ...ended.map((e) => e.client_name)]);
  const fixed = { ...before.fixed };
  for (const grant of grants) {
    if (connectionState(grant, credentials, now).kind === "silent") {
      silent.add(grant.id);
      delete fixed[grant.id];
      continue;
    }
    // Running again is not enough: it takes a moment more to be reachable.
    if (silent.has(grant.id) && serves(grantComputer(grant, credentials), now)) {
      silent.delete(grant.id);
      fixed[grant.id] = "computer";
    }
    if (gone.delete(grant.client_name)) fixed[grant.id] = "reconnected";
  }
  const next = { silent: [...silent], ended: [...gone], fixed };
  return JSON.stringify(next) === JSON.stringify(before) ? before : next;
}

function serves(computer: AgentCredential | null, now: number): boolean {
  // An API that does not say: nothing more to wait for.
  if (!computer || computer.cloud_serving_at === undefined) return true;
  const at = parseServerTime(computer.cloud_serving_at);
  return at !== null && now - at <= SERVING_WITHIN_MS;
}
