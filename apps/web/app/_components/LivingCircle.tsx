"use client";

import { avatarColorIndex, avatarInitial } from "../../lib/inbox/conversations";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useId, useMemo, useState } from "react";
import { recentAutoReplies } from "../../lib/agents/agent-status";
import { useAuditLogQuery, useContactsQuery, useMessagesQuery } from "../../lib/api/hooks";
import { formatPartyLabel, indexContactsByDid, resolveParticipantLabel } from "../../lib/api/labels";
import type { Agent } from "../../lib/api/types";
import type { AttentionItem } from "../../lib/home/attention";
import { buildCircle, replyExpected, type CircleState } from "../../lib/home/circle";
import { useTranslation } from "../../lib/i18n";
import { conversationsHref } from "../../lib/url/conversations";

/** One sign per person; the caller decides which matters most. */
export type PointMark = "wait" | "in" | "out" | "unread" | "done" | "quiet";
type Point = {
  did: string;
  key: string;
  name: string;
  agent?: string;
  mark?: PointMark;
  /** What the mark says in words, under the name. */
  note?: string;
  unregistered?: boolean;
  /** In place of the first letter. */
  icon?: string;
  /** A place for someone still to come: drawn faintly, not pressed. */
  ghost?: boolean;
  /** Something is wrong with what they sent. */
  warning?: string;
};
const LEGEND = ["flow", "wait", "done", "unread", "unregistered", "quiet"] as const;

function inLegend(p: Point): (typeof LEGEND)[number][] {
  return [
    ...(p.mark === "in" || p.mark === "out" ? (["flow"] as const) : p.mark ? [p.mark] : []),
    ...(p.unregistered ? (["unregistered"] as const) : []),
  ];
}
const slots = [
  [24, 24],
  [74, 24],
  [84, 54],
  [65, 81],
  [31, 80],
  [15, 53],
];
const positions = [[0], [0, 1], [0, 1, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5]];
const palette = ["#f9c69c", "#c0c3ff", "#a9decc", "#ffe4a4", "#f3b7cd", "#a5d6f5"];

export function CircleSwitch({
  map,
  onChange,
}: {
  map: boolean;
  onChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="circle-switch">
      {(["map", "list"] as const).map((key, index) => (
        <button
          key={key}
          type="button"
          data-testid={"circle-" + key}
          aria-pressed={map === (index === 0)}
          onClick={() => onChange(index === 0)}
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden="true"
          >
            {index === 0 ? (
              <>
                <circle cx="10" cy="10" r="3" />
                <circle cx="10" cy="10" r="8" />
                <circle cx="17" cy="6" r="2" fill="currentColor" />
              </>
            ) : (
              <path d="M2 5h2m3 0h11M2 10h2m3 0h11M2 15h2m3 0h11" />
            )}
          </svg>
          {t("circle." + key)}
        </button>
      ))}
    </div>
  );
}

export function LivingCircle({
  points,
  active,
  select,
  center,
  say,
  legend = true,
}: {
  points: Point[];
  active?: string;
  select: (key: string) => void;
  center?: string;
  /** One line at the bottom of the drawing. */
  say?: string;
  legend?: boolean;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const start = offset < points.length ? offset : 0;
  const current = points.slice(start, start + 6);
  const coords = positions[current.length - 1] ?? [];
  const pathId = useId();
  const shown = new Set(current.flatMap(inLegend));
  return (
    <div className="circle-wrap">
      <div className="circle-sky">
        <svg viewBox="0 0 600 440" preserveAspectRatio="none" aria-hidden="true">
          {Array.from({ length: 108 }, (_, i) => (
            <circle
              key={i}
              cx={(i * 179) % 600}
              cy={(i * i * 79) % 439}
              r={(i % 3) * 0.42 + 0.45}
              fill="var(--sky-accent)"
              opacity={0.14 + (i % 5) * 0.08}
            />
          ))}
          {[69, 131, 191, 248].map((r) => (
            <circle key={r} cx="300" cy="220" r={r} stroke="var(--sky-accent)" strokeOpacity={0.1} fill="none" />
          ))}
          {current.map((p, i) => {
            const [x, y] = slots[coords[i]];
            const flows = p.mark === "in" || p.mark === "out";
            return (
              <Fragment key={p.key}>
                <path
                  id={`${pathId}${i}`}
                  className={
                    "circle-path" +
                    (p.ghost ? " ghost" : p.mark === "wait" ? " wait" : flows ? " flow" : "") +
                    (active === p.key ? " circle-path-active" : "")
                  }
                  d={`M300 220 Q${x * 3 + 184} ${y * 2.2 + 72} ${x * 6} ${y * 4.4}`}
                />
                {flows ? (
                  // Out from the person's AI, or in towards it.
                  <circle className="circle-light" r="4" key={p.mark}>
                    <animateMotion
                      dur="2.4s"
                      repeatCount="indefinite"
                      calcMode="linear"
                      keyTimes="0;1"
                      keyPoints={p.mark === "in" ? "1;0" : "0;1"}
                    >
                      <mpath href={`#${pathId}${i}`} />
                    </animateMotion>
                  </circle>
                ) : null}
              </Fragment>
            );
          })}
        </svg>
        <Link
          href="/settings/agents"
          className="circle-point circle-core"
          title={t("nav.agentSettings")}
          aria-label={t("nav.agentSettings")}
        >
          <span>✧</span>
          <b>{center || t("circle.me")}</b>
        </Link>
        {current.map((p, i) => {
          const [x, y] = slots[coords[i]];
          if (p.ghost)
            return (
              <div key={p.key} className="circle-point ghost" style={{ left: x + "%", top: y + "%" }} aria-hidden={!p.name}>
                <span aria-hidden="true">{p.icon}</span>
                <b>{p.name}</b>
                {p.note ? <small>{p.note}</small> : null}
              </div>
            );
          const full = [
            p.name,
            p.agent,
            p.warning ?? (p.unregistered ? t("messages.tagUnknown") : null),
            p.note,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={p.key}
              type="button"
              className={"circle-point" + (p.unregistered ? " unregistered" : "")}
              data-mark={p.mark}
              data-testid="circle-node"
              aria-pressed={active === p.key}
              title={full}
              aria-label={full}
              style={{ left: x + "%", top: y + "%" }}
              onClick={() => select(p.key)}
            >
              <span style={{ backgroundColor: palette[avatarColorIndex(p.did)] }}>
                {p.icon ?? avatarInitial(p.name)}
              </span>
              <b dir="auto">{p.name}</b>
              {p.note || p.agent ? <small>{p.note ?? p.agent}</small> : null}
              {p.warning ? (
                <i className="warn">!</i>
              ) : p.mark === "unread" ? (
                <i className="unread" />
              ) : p.mark === "done" ? (
                <i className="done">✓</i>
              ) : null}
            </button>
          );
        })}
        {say ? <p className="circle-say">{say}</p> : null}
      </div>
      {legend && shown.size > 0 ? (
        <div className="circle-key">
          <ul className="circle-legend" data-testid="circle-legend">
            {LEGEND.filter((k) => shown.has(k)).map((k) => (
              <li key={k} data-k={k}>
                {t(`circle.legend.${k}`)}
              </li>
            ))}
          </ul>
          <details>
            <summary>{t("circle.howTo")}</summary>
            <p>
              {shown.has("unregistered") ? t("circle.unlisted") : null} {t("circle.press")}
            </p>
          </details>
        </div>
      ) : null}
      {points.length > 6 ? (
        <div className="circle-pages">
          <button
            type="button"
            disabled={!start}
            onClick={() => setOffset(start - 6)}
            aria-label={t("circle.prev")}
          >
            ←
          </button>
          <span aria-live="polite">
            {start + 1}–{start + current.length} / {points.length}
          </span>
          <button
            type="button"
            disabled={start + 6 >= points.length}
            onClick={() => setOffset(start + 6)}
            aria-label={t("circle.next")}
          >
            →
          </button>
        </div>
      ) : null}
    </div>
  );
}

type HomeProps = {
  agents: Agent[];
  /** One picked agent; null for all of them. */
  only: Agent | null;
  waiting: AttentionItem[];
  /** Open what waits in the list beside the drawing. */
  onWaiting: (attentionKey: string) => void;
};
type Entry = Point & { href: string; attentionKey?: string };

const ALL = { agentDid: "all", status: "all", page: 1, perPage: 100 } as const;
/** Home reads the same lists everywhere, so each is fetched once. */
export const HOME_LISTS = {
  inbox: { ...ALL, folder: "inbox" },
  sent: { ...ALL, folder: "sent" },
  archive: { ...ALL, folder: "archive" },
} as const;

/** Home's network. Reads the lists only: never bodies, and marks nothing read. */
export function ContactCircle({ agents, only, waiting, onWaiting }: HomeProps) {
  const { t } = useTranslation();
  const contacts = useContactsQuery();
  const inbox = useMessagesQuery(
    HOME_LISTS.inbox,
    // The server does not announce a reply being written: look while one may be.
    { refetchInterval: (data) => (replyExpected(data?.messages ?? [], Date.now()) ? 5_000 : false) },
  );
  const sent = useMessagesQuery(HOME_LISTS.sent);
  // The same query as 「AI が対応したこと」, so it is fetched once.
  const audit = useAuditLogQuery(
    { event: "auto_reply_sent", limit: 40, ...(only ? { aid: only.aid } : {}) },
    { refetchInterval: 30_000 },
  );
  // What just happened stops being "just now" by itself.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const people = useMemo(() => contacts.data?.contacts ?? [], [contacts.data]);
  const entries = useMemo<Entry[]>(() => {
    const list = (q: typeof inbox) => ({
      messages: q.data?.messages ?? [],
      // Not read yet or failed: say nothing that needs the older ones.
      complete: q.data !== undefined && q.data.total <= q.data.messages.length,
    });
    const byDid = indexContactsByDid(people);
    return buildCircle({
      agents,
      as: only?.did ?? null,
      contacts: people,
      inbox: list(inbox),
      sent: list(sent),
      waiting,
      replies: recentAutoReplies(audit.data?.events ?? [], 40),
      // Data can be newer than the last tick.
      now: Math.max(now, inbox.dataUpdatedAt, audit.dataUpdatedAt),
    }).map((e) => ({
      key: e.did,
      did: e.did,
      name: formatPartyLabel(resolveParticipantLabel(e.did, e.serverLabel, byDid, agents), t),
      unregistered: e.unregistered,
      ...marked(e.state, t),
      href: e.ownDid ? conversationsHref({ with: e.did, as: e.ownDid }) : "/compose?with=" + encodeURIComponent(e.did),
    }));
  }, [agents, only, people, inbox, sent, waiting, audit.data, audit.dataUpdatedAt, now, t]);

  if (contacts.isPending || inbox.isPending) return <p>{t("home.loading")}</p>;
  if (contacts.isError)
    return (
      <div className="home-error" role="alert">
        <span>{t("circle.failed")}</span>
        <button type="button" className="home-btn" onClick={() => void contacts.refetch()}>
          {t("home.retry")}
        </button>
      </div>
    );
  if (inbox.isError && !people.length)
    return (
      <Link className="home-link" href="/conversations">
        {t("inbox.fetchError")} · {t("nav.conversations")} →
      </Link>
    );
  return (
    <HomeCircle
      key={only?.did}
      only={only ?? (agents.length === 1 ? agents[0] : null)}
      entries={entries}
      recent={!people.length && entries.length > 0}
      locked={people.length > 0 && !people.some((c) => c.readable)}
      onWaiting={onWaiting}
    />
  );
}

function marked(
  state: CircleState,
  t: (key: string, vars?: Record<string, string | number>) => string,
): Pick<Entry, "mark" | "note" | "attentionKey"> {
  switch (state.kind) {
    case "wait":
      return { mark: "wait", note: t(`circle.note.${state.why}`), attentionKey: state.attentionKey };
    case "replying":
      return { mark: "out", note: t("circle.note.replying") };
    case "replied":
      return { mark: "out", note: t(`circle.note.${state.action}`) };
    case "arrived":
      return { mark: "in", note: t("circle.note.arrived") };
    case "unread":
      return { mark: "unread", note: t("messages.unreadCount", { count: state.n }) };
    case "done":
      return { mark: "done", note: t(`circle.note.${state.action}`) };
    case "quiet":
      return { mark: "quiet" };
    case "none":
      return {};
  }
}

function HomeCircle({
  only,
  entries,
  recent,
  locked,
  onWaiting,
}: {
  only: Agent | null;
  entries: Entry[];
  recent: boolean;
  locked: boolean;
  onWaiting: (attentionKey: string) => void;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const [map, setMap] = useState(true);
  const [search, setSearch] = useState("");
  const points = entries.filter((p) =>
    [p.name, p.agent].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <section className="circle-home" aria-label={t(recent ? "circle.recent" : "circle.title")}>
      <div className="circle-bar">
        <h2>{t(recent ? "circle.recent" : "circle.title")}</h2>
        {entries.length > 0 ? <CircleSwitch map={map} onChange={setMap} /> : null}
      </div>
      {entries.length > 0 ? (
        <input
          type="search"
          className="circle-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={t(recent ? "circle.find" : "circle.search")}
          placeholder={t(recent ? "circle.find" : "circle.search")}
        />
      ) : null}
      {!entries.length ? (
        <div className="circle-intro">
          <span aria-hidden="true">✧</span>
          <p>{t(locked ? "circle.locked" : "circle.empty")}</p>
          <Link className="home-btn primary" href="/contacts">
            {t("nav.contacts")} →
          </Link>
        </div>
      ) : !points.length ? (
        <p>{t("circle.none")}</p>
      ) : map ? (
        <LivingCircle
          key={search}
          points={points}
          center={only?.label}
          select={(key) => {
            const entry = points.find((p) => p.key === key);
            if (entry?.attentionKey) onWaiting(entry.attentionKey);
            else if (entry) router.push(entry.href);
          }}
        />
      ) : (
        <div className="circle-directory">
          {points.map((p) => (
            <Link key={p.key} href={p.href} prefetch={false}>
              <b>{p.name}</b>
              <small>{p.note ?? (p.unregistered ? t("messages.tagUnknown") : "")}</small> →
            </Link>
          ))}
        </div>
      )}
      <div className="circle-links">
        <Link href="/contacts">{t("nav.contacts")}</Link>
        <Link href="/conversations">{t("nav.conversations")}</Link>
        <Link href={only ? "/settings/agents?agent=" + encodeURIComponent(only.did) : "/settings/agents"}>
          {t("nav.agentSettings")} ↗
        </Link>
      </div>
    </section>
  );
}
