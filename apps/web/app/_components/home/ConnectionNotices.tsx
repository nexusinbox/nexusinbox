"use client";

// Above everything on Home (docs/57 P0-3): an AI app's connection that
// needs the person. Nothing when all of them work.

import Link from "next/link";
import { homeNotices, type HomeNotice } from "../../../lib/agents/ai-connections";
import { useAgentCredentialsQuery, useOAuthGrantsQuery } from "../../../lib/api/hooks";
import type { Agent } from "../../../lib/api/types";
import { formatDayAndTime } from "../../../lib/format/messageTime";
import { useTranslation } from "../../../lib/i18n";
import { useNow } from "../AgentStatusCard";
import { agentPageLink } from "./HomeStatus";

export function ConnectionNotices({ agents }: { agents: Agent[] }) {
  const { t, locale } = useTranslation();
  const grants = useOAuthGrantsQuery().data;
  const credentials = useAgentCredentialsQuery().data?.credentials;
  const now = useNow(60_000);
  if (!grants) return null;
  const text = (n: HomeNotice, agent: string): [string, string, string] => {
    if (n.kind === "silent") {
      return [
        t("connectedAIs.homeSilent"),
        t("connectedAIs.homeSilentSub", { apps: n.apps.join(t("connectedAIs.and")), agent }),
        t("connectedAIs.homeSilentOpen"),
      ];
    }
    if (n.kind === "expiring") {
      return [
        t("connectedAIs.homeExpiring", { app: n.app, n: n.days }),
        t("connectedAIs.expiringSub", { when: formatDayAndTime(n.until, locale), app: n.app }),
        t("connectedAIs.homeOpen"),
      ];
    }
    return [
      t("connectedAIs.homeEnded", { app: n.app }),
      t(`connectedAIs.ended_${n.reason}`, { app: n.app }),
      t("connectedAIs.reconnect"),
    ];
  };
  return homeNotices(grants.grants, grants.ended ?? [], credentials, now).map((n) => {
    const agent = agents.find((a) => a.aid === n.aid);
    if (!agent) return null;
    const [title, sub, open] = text(n, agent.label);
    return (
      <section key={n.key} className="home-box conn-home" data-testid={`connection-notice-${n.kind}`}>
        <div>
          <b>{title}</b>
          <p className="home-muted">{sub}</p>
        </div>
        <Link href={`${agentPageLink(agent)}&open=ai`} className="home-btn primary">
          {open}
        </Link>
      </section>
    );
  });
}
