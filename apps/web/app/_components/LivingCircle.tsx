"use client";

import { groupConversations, avatarColorIndex, avatarInitial } from "../../lib/inbox/conversations";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAgentsQuery, useMessagesQuery, useContactsQuery } from "../../lib/api/hooks";
import { useTranslation } from "../../lib/i18n";
import { conversationsHref } from "../../lib/url/conversations";

type Point = {
  did: string;
  key: string;
  name: string;
  agent?: string;
  unread?: number;
  warning?: string;
};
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
}: {
  points: Point[];
  active?: string;
  select: (key: string) => void;
  center?: string;
}) {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const start = offset < points.length ? offset : 0;
  const current = points.slice(start, start + 6);
  const coords = positions[current.length - 1] ?? [];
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
            return (
              <path
                key={p.key}
                className={active === p.key ? "circle-path-active" : ""}
                d={`M300 220 Q${x * 3 + 184} ${y * 2.2 + 72} ${x * 6} ${y * 4.4}`}
                fill="none"
                stroke={p.unread ? "var(--sky-unread)" : "var(--sky-accent)"}
                strokeOpacity={p.unread ? 1 : 0.55}
              />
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
          const full = [
            p.name,
            p.agent,
            p.warning,
            p.unread ? t("messages.unreadCount", { count: p.unread }) : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              key={p.key}
              type="button"
              className="circle-point"
              data-testid="circle-node"
              aria-pressed={active === p.key}
              title={full}
              aria-label={full}
              style={{ left: x + "%", top: y + "%" }}
              onClick={() => select(p.key)}
            >
              <span style={{ backgroundColor: palette[avatarColorIndex(p.did)] }}>
                {avatarInitial(p.name)}
              </span>
              <b dir="auto">{p.name}</b>
              {p.agent ? <small>{p.agent}</small> : null}
              {p.warning || p.unread ? <i>{p.warning ? "!" : p.unread}</i> : null}
            </button>
          );
        })}
      </div>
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

type HomeProps = { as?: string; label?: string };
type Entry = Point & { href: string };

export function ContactCircle({ as, label }: HomeProps) {
  const query = useContactsQuery();
  const { t } = useTranslation();
  if (query.isPending) return <p>{t("home.loading")}</p>;
  if (query.isError)
    return (
      <div className="home-error" role="alert">
        <span>{t("circle.failed")}</span>
        <button type="button" className="home-btn" onClick={() => void query.refetch()}>
          {t("home.retry")}
        </button>
      </div>
    );
  if (!query.data.contacts.length) return <RecentCircle as={as} label={label} />;
  const entries = query.data.contacts
    .filter((c) => c.readable)
    .map((c) => ({
      key: c.did,
      did: c.did,
      name: c.person_name,
      agent: c.agent_label ?? undefined,
      href: as
        ? conversationsHref({ with: c.did, as })
        : "/compose?with=" + encodeURIComponent(c.did),
    }));
  return <HomeCircle as={as} label={label} entries={entries} locked={!entries.length} />;
}

// Reuse the conversation index cache. Never fetch bodies or mark messages read here.
function RecentCircle({ as, label }: HomeProps) {
  const { t } = useTranslation();
  const agents = useAgentsQuery();
  const inbox = useMessagesQuery({
    agentDid: "all",
    status: "all",
    folder: "inbox",
    page: 1,
    perPage: 100,
  });
  if (inbox.isPending) return <p>{t("home.loading")}</p>;
  if (inbox.isError)
    return (
      <Link className="home-link" href="/conversations">
        {t("inbox.fetchError")} · {t("nav.conversations")} →
      </Link>
    );
  const entries = groupConversations(inbox.data.messages, agents.data?.agents ?? [])
    .filter((c) => c.ownAgent && (!as || as === c.ownAgent.did))
    .map((c) => ({
      key: c.key,
      did: c.counterpartDid,
      name: c.latest.entry.sender_label || t("messages.tagUnknown"),
      agent: as ? undefined : c.ownAgent?.label,
      unread: c.unread,
      warning: t("messages.tagUnknown"),
      href: conversationsHref({ with: c.counterpartDid, as: c.ownAgent?.did }),
    }));
  return (
    <HomeCircle key={as} as={as} label={label} entries={entries} recent={entries.length > 0} />
  );
}

function HomeCircle({
  as,
  label,
  entries,
  recent,
  locked,
}: HomeProps & { entries: Entry[]; recent?: boolean; locked?: boolean }) {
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
      {recent ? <small className="home-muted">{t("circle.unlisted")}</small> : null}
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
          center={label}
          select={(key) => {
            const entry = points.find((p) => p.key === key);
            if (entry) router.push(entry.href);
          }}
        />
      ) : (
        <div className="circle-directory">
          {points.map((p) => (
            <Link key={p.key} href={p.href} prefetch={false}>
              <b>{p.name}</b>
              <small>{p.agent}</small> →
            </Link>
          ))}
        </div>
      )}
      <div className="circle-links">
        <Link href="/contacts">{t("nav.contacts")}</Link>
        <Link href="/conversations">{t("nav.conversations")}</Link>
        <Link href={as ? "/settings/agents?agent=" + encodeURIComponent(as) : "/settings/agents"}>
          {t("nav.agentSettings")} ↗
        </Link>
      </div>
    </section>
  );
}
