"use client";

// AI apps connected to an agent over OAuth (docs/33 §10, docs/57): whether
// each can be used now, until when, why one ended, and a way to disconnect.
// Shown under the agent's 詳細.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { elapsed, parseServerTime, type CloudAccessStatus } from "../../lib/agents/agent-status";
import { connectionState, grantComputer, NOTHING_SEEN, trackRecovery, type ConnectionState } from "../../lib/agents/ai-connections";
import {
  useAgentCredentialsQuery,
  useDeleteOAuthGrantMutation,
  useDismissOAuthNoticeMutation,
  useOAuthGrantsQuery,
} from "../../lib/api/hooks";
import type { Agent, AgentCredential, EndedOAuthGrant, OAuthGrant } from "../../lib/api/types";
import { formatDayAndTime, formatListTimestamp } from "../../lib/format/messageTime";
import { useTranslation } from "../../lib/i18n";
import { CommandLine } from "./AgentSetup";
import { ConnectionCheck } from "./ConnectionCheck";

/** While a connection is ended, look this often whether the app was allowed again. */
const RECONNECT_POLL_MS = 10_000;

export function ConnectedAIs({ agent, cloud, now }: { agent: Agent; cloud: CloudAccessStatus; now: number }) {
  const { t, locale } = useTranslation();
  const aid = agent.aid;
  const grantsQuery = useOAuthGrantsQuery();
  const credentialsQuery = useAgentCredentialsQuery();
  const [status, setStatus] = useState("");
  const grants = (grantsQuery.data?.grants ?? []).filter((g) => g.aid === aid);
  const ended = (grantsQuery.data?.ended ?? []).filter((e) => e.aid === aid);

  // A notice on Home leads here (?open=ai): show this, not the top of the page.
  const panel = useRef<HTMLDivElement | null>(null);
  const loaded = !!grantsQuery.data && !!credentialsQuery.data;
  useEffect(() => {
    if (loaded && new URLSearchParams(window.location.search).get("open") === "ai") {
      panel.current?.scrollIntoView({ block: "start" });
    }
  }, [loaded]);

  // With either answer missing, what is on the screen is only what was known.
  const failed = grantsQuery.isError || credentialsQuery.isError;
  const checkedAt = Math.min(grantsQuery.dataUpdatedAt, credentialsQuery.dataUpdatedAt);
  const when = checkedAt > 0 ? formatListTimestamp(new Date(checkedAt).toISOString(), { locale }) : null;
  // Only the person's own check is shown as one, not the regular ones.
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    await Promise.all([grantsQuery.refetch(), credentialsQuery.refetch()]);
    setChecking(false);
  };

  const refetchGrants = grantsQuery.refetch;
  const waiting = ended.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refetchGrants();
    }, RECONNECT_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, refetchGrants]);

  const [recovery, setRecovery] = useState(NOTHING_SEEN);
  const grantsData = grantsQuery.data;
  const credentialsData = credentialsQuery.data;
  useEffect(() => {
    if (failed || !grantsData || !credentialsData) return;
    const mine = (x: { aid: string }) => x.aid === aid;
    setRecovery((before) =>
      trackRecovery(before, grantsData.grants.filter(mine), (grantsData.ended ?? []).filter(mine), credentialsData.credentials, now),
    );
  }, [failed, grantsData, credentialsData, aid, now]);

  let body: ReactNode;
  if (!grantsQuery.data || !credentialsQuery.data) {
    body = failed ? null : <p className="item-sub">{t("common.loading")}</p>;
  } else if (grants.length + ended.length === 0) {
    body = (
      <p className="item-sub">{cloud.kind === "off" && !failed ? t("connectedAIs.cloudOff") : t("connectedAIs.empty")}</p>
    );
  } else {
    body = (
      <>
        {grants.map((g) => (
          <Connection
            key={g.id}
            agent={agent}
            grant={g}
            fixed={recovery.fixed[g.id] ?? null}
            starting={recovery.silent.includes(g.id)}
            credentials={credentialsQuery.data.credentials}
            now={now}
            known={failed ? { at: checkedAt, when: when ?? "" } : null}
            onStatus={setStatus}
          />
        ))}
        {ended.map((e) => (
          <Ended key={e.id} ended={e} agentLabel={agent.label} url={cloud.kind === "ready" ? cloud.url : null} onStatus={setStatus} />
        ))}
      </>
    );
  }

  return (
    <div className="panel" style={{ marginTop: 10 }} data-testid="connected-ais" ref={panel}>
      <p className="item-title">{t("connectedAIs.title")}</p>
      {failed ? (
        <p className="conn-warn" role="alert">
          {when ? t("connectedAIs.checkFailedSince", { when }) : t("connectedAIs.checkFailed")}
        </p>
      ) : null}
      {body}
      {status ? (
        <p className="item-sub" role="status">
          {status}
        </p>
      ) : null}
      <div className="conn-foot">
        <span>
          {!when
            ? ""
            : !failed && now - checkedAt < 60_000
              ? t("connectedAIs.checkedNow")
              : t("connectedAIs.checked", { when })}
        </span>
        <button type="button" className="conn-link" onClick={() => void recheck()} disabled={checking} data-testid="connected-ais-recheck">
          {checking ? t("connectedAIs.checking") : t("connectedAIs.recheck")}
        </button>
      </div>
    </div>
  );
}

const TONE = { ok: "ok", expiring: "warn", silent: "warn", unreachable: "warn", unknownComputer: "off" } as const;

function Connection({
  agent,
  grant,
  fixed,
  starting,
  credentials,
  now,
  known,
  onStatus,
}: {
  agent: Agent;
  grant: OAuthGrant;
  /** Put right while this page was open. */
  fixed: "computer" | "reconnected" | null;
  /** The computer answers again, but AI apps cannot reach it yet. */
  starting: boolean;
  credentials: AgentCredential[];
  now: number;
  /** The last check failed: when the last good answer came. */
  known: { at: number; when: string } | null;
  onStatus: (text: string) => void;
}) {
  const { t, locale } = useTranslation();
  const disconnect = useDeleteOAuthGrantMutation();
  const [checkOpen, setCheckOpen] = useState(false);
  const unknown = known !== null;
  const state = connectionState(grant, credentials, known ? known.at : now);
  const usable = !unknown && (state.kind === "ok" || state.kind === "expiring");
  const computer = grantComputer(grant, credentials);
  const until = parseServerTime(grant.renew_by);
  const scope = grant.scope.includes("inbox.draft") ? t("connectedAIs.readAndDraft") : t("connectedAIs.readOnly");
  const ago = (at: number) => {
    const e = elapsed(at, known ? known.at : now);
    return t(`agentStatus.ago.${e.unit}`, { n: e.value });
  };
  const text = (s: ConnectionState): string => {
    if (starting && s.kind === "unreachable") return t("connectedAIs.starting");
    if (s.kind === "expiring") return t("connectedAIs.expiring", { n: s.days });
    if (s.kind === "silent") {
      return s.lastSeenAt === null ? t("connectedAIs.silentNever") : t("connectedAIs.silent", { ago: ago(s.lastSeenAt) });
    }
    if (s.kind === "unreachable") return t("connectedAIs.unreachable");
    return t(s.kind === "ok" ? "connectedAIs.ok" : "connectedAIs.unknownComputer");
  };
  const day = (iso: string) => {
    const at = parseServerTime(iso);
    return at === null ? "--" : formatListTimestamp(new Date(at).toISOString(), { locale });
  };

  return (
    <div className="conn" data-testid="connected-ai" data-state={unknown ? "unknown" : state.kind}>
      <div className="conn-top">
        <strong>{grant.client_name}</strong>
        <span className="conn-muted">{scope}</span>
      </div>
      <p className="conn-state">
        <span className={`home-dot ${unknown ? "unknown" : TONE[state.kind]}`} aria-hidden />
        {known ? t("connectedAIs.stateUnknown", { when: known.when, state: text(state) }) : text(state)}
      </p>
      {!unknown && state.kind === "expiring" && until !== null ? (
        <p className="conn-muted">
          {t("connectedAIs.expiringSub", { when: formatDayAndTime(until, locale), app: grant.client_name })}
        </p>
      ) : null}
      {!unknown && state.kind === "silent" ? (
        <div className="conn-help">
          <b>{t("connectedAIs.silentTitle")}</b>
          <ol>
            <li>{t("connectedAIs.silentPower")}</li>
            <li>{t("connectedAIs.silentNetwork")}</li>
            <li>
              {t("connectedAIs.silentStart")} <code>nexusinbox start</code>
            </li>
          </ol>
          <p className="conn-muted">{t("connectedAIs.silentKept")}</p>
          <p className="conn-muted">{t("connectedAIs.silentWatch")}</p>
        </div>
      ) : null}
      {!unknown && state.kind === "unreachable" ? (
        <p className="conn-muted">
          {starting ? null : t("connectedAIs.unreachableSub")} {t("cloudAccess.preparingSlow")}
        </p>
      ) : null}
      {usable && fixed ? (
        <p className="conn-ok" role="status">
          <b>{t(`connectedAIs.fixed_${fixed}`, { app: grant.client_name })}</b>
          <br />
          {t(`connectedAIs.fixed_${fixed}Sub`, { scope })}
        </p>
      ) : null}
      {/* Once open it stays, whatever a later check says: it holds the word being compared. */}
      {checkOpen ? (
        <ConnectionCheck agent={agent} grant={grant} onClose={() => setCheckOpen(false)} />
      ) : usable ? (
        <div className="conn-acts">
          <button className={fixed ? "btn primary" : "btn"} type="button" onClick={() => setCheckOpen(true)}>
            {t("connectionCheck.open")}
          </button>
        </div>
      ) : null}
      <details>
        <summary>{t("connectedAIs.more")}</summary>
        <dl>
          <dt>{t("connectedAIs.scope")}</dt>
          <dd>{t("connectedAIs.scopeValue", { scope })}</dd>
          <dt>{t("connectedAIs.computer")}</dt>
          <dd>{computer ? computer.label : t("connectedAIs.unknownComputer")}</dd>
          {until !== null ? (
            <>
              <dt>{t("connectedAIs.until")}</dt>
              <dd>{t("connectedAIs.untilValue", { when: formatDayAndTime(until, locale) })}</dd>
            </>
          ) : null}
          <dt>{t("connectedAIs.allowedOn")}</dt>
          <dd>{day(grant.created_at)}</dd>
          <dt>{t("connectedAIs.lastUsed")}</dt>
          <dd>{day(grant.last_used_at)}</dd>
        </dl>
        <p className="conn-muted">{t("connectedAIs.note")}</p>
        <button
          className="btn"
          type="button"
          disabled={disconnect.isPending}
          onClick={async () => {
            onStatus("");
            try {
              await disconnect.mutateAsync(grant.id);
              onStatus(t("connectedAIs.disconnected", { app: grant.client_name }));
            } catch {
              onStatus(t("connectedAIs.disconnectFailed"));
            }
          }}
        >
          {t("connectedAIs.disconnect")}
        </button>
      </details>
    </div>
  );
}

function Ended({
  ended,
  agentLabel,
  url,
  onStatus,
}: {
  ended: EndedOAuthGrant;
  agentLabel: string;
  /** The URL to connect to; null until cloud AIs can be used. */
  url: string | null;
  onStatus: (text: string) => void;
}) {
  const { t } = useTranslation();
  const dismiss = useDismissOAuthNoticeMutation();
  return (
    <div className="conn" data-testid="ended-ai">
      <div className="conn-top">
        <strong>{ended.client_name}</strong>
        <span className="conn-muted">{t("connectedAIs.endedLabel")}</span>
      </div>
      <p className="conn-state">
        <span className="home-dot off" aria-hidden />
        {t(`connectedAIs.ended_${ended.reason}`, { app: ended.client_name })}
      </p>
      <div className="conn-help">
        <b>{t("connectedAIs.reconnect")}</b>
        {url ? (
          <ol>
            <li>
              {t("connectedAIs.reconnect1")}
              <CommandLine command={url} testId="reconnect-url" />
            </li>
            <li>{t("connectedAIs.reconnect2", { app: ended.client_name })}</li>
            <li>{t("connectedAIs.reconnect3", { agent: agentLabel })}</li>
          </ol>
        ) : (
          <p>{t("connectedAIs.reconnectFirst")}</p>
        )}
      </div>
      {url ? <p className="conn-muted">{t("connectedAIs.reconnectWatch", { app: ended.client_name })}</p> : null}
      <div className="conn-acts">
        <button
          className="btn"
          type="button"
          disabled={dismiss.isPending}
          onClick={async () => {
            onStatus("");
            try {
              await dismiss.mutateAsync(ended.id);
            } catch {
              onStatus(t("connectedAIs.dismissFailed"));
            }
          }}
        >
          {t("connectedAIs.dismiss")}
        </button>
      </div>
    </div>
  );
}
