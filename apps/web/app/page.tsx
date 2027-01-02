"use client";

// ホーム (docs/41 §6): what needs the person, what the AI did, and whether
// the auto-replies run. The conversations are on /conversations; an old link
// to / that names a conversation is sent there (next.config.ts).

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ContactCircle, HOME_LISTS } from "./_components/LivingCircle";
import { AppShell } from "./_components/AppShell";
import { ColumnHandle } from "./_components/ColumnHandle";
import { AiQuickStart } from "./_components/AiQuickStart";
import { InboxAgentBar } from "./_components/InboxAgentBar";
import { ConnectionNotices } from "./_components/home/ConnectionNotices";
import { DeviceUpkeep } from "./_components/home/DeviceUpkeep";
import { HomeActivity } from "./_components/home/HomeActivity";
import { HomeAttention } from "./_components/home/HomeAttention";
import { FirstRunDrawing, FirstRunHead, FirstRunSteps } from "./_components/home/FirstRunHome";
import { TrialCardNotice } from "./_components/home/TrialCardNotice";
import { HomeStatus } from "./_components/home/HomeStatus";
import { useAgentsQuery, useContactsQuery, useMessagesQuery } from "../lib/api/hooks";
import type { Agent } from "../lib/api/types";
import { agentOfItem, narrowAttention, type AttentionItem } from "../lib/home/attention";
import { isFirstRun } from "../lib/home/first-run";
import { useAttention, type Attention } from "../lib/home/use-attention";
import { useTranslation } from "../lib/i18n";

const NOTHING: AttentionItem[] = [];

/** Nobody but the person's own agents yet (docs/49 stage 2). */
function useFirstRun(agents: Agent[], attention: Attention): boolean {
  const contacts = useContactsQuery().data?.contacts;
  const inbox = useMessagesQuery(HOME_LISTS.inbox).data;
  const sent = useMessagesQuery(HOME_LISTS.sent).data;
  const waiting = attention.state === "ready" ? attention.now : null;
  const maybe = isFirstRun({ agents, contacts, lists: [inbox, sent], waiting });
  // Asked only of those who look new: the archive may hold older people.
  const archive = useMessagesQuery(HOME_LISTS.archive, { enabled: maybe }).data;
  return maybe && isFirstRun({ agents, contacts, lists: [archive], waiting });
}

export default function HomePage() {
  const { t } = useTranslation();
  const agentsQuery = useAgentsQuery();
  const agents = useMemo(() => agentsQuery.data?.agents ?? [], [agentsQuery.data]);
  const attention = useAttention();
  const router = useRouter();
  // Someone with no agent yet starts with the first-run guide (docs/41 §5.2).
  const noAgents = agentsQuery.isSuccess && agents.length === 0;
  useEffect(() => {
    if (noAgents) router.replace("/onboarding");
  }, [noAgents, router]);
  // With two or more agents, one can be picked; "" is all of them.
  const [only, setOnly] = useState("");
  const picked = agents.find((a) => a.id === only) ?? null;
  // A person tapped in the drawing: their row in the list opens.
  const [opened, setOpened] = useState<{ key: string; n: number } | null>(null);
  const shownAgents = picked ? [picked] : agents;
  const shown: Attention =
    picked && attention.state === "ready"
      ? { ...attention, ...narrowAttention(attention, (item) => agentOfItem(item, agents)?.id === picked.id) }
      : attention;

  const first = useFirstRun(agents, attention) ? shownAgents[0] : null;

  return (
    <AppShell title={t("home.title")} activePath="/">
      {/* Browser-side auto-replies run while this screen is open too. */}
      <InboxAgentBar agents={agents} />
      <DeviceUpkeep agents={agents} />
      <div className="home" data-testid="home">
        {/* The page name is in the header; here, whose Home it is. */}
        <div className="home-head">
          {agents.length === 1 ? <span className="home-agent-one">{agents[0].label}</span> : null}
          {agents.length > 1 ? (
            <select
              className="home-select"
              aria-label={t("home.pickAgent")}
              value={only}
              onChange={(event) => setOnly(event.target.value)}
            >
              <option value="">{t("home.allAgents")}</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        {agentsQuery.isSuccess && agents.length === 0 ? (
          <section className="home-section" data-testid="home-no-agents">
            <div className="home-box">
              <div className="home-error" style={{ background: "var(--surface-alt)" }}>
                <span className="home-error-text">
                  <b>{t("home.noAgents")}</b>
                  <br />
                  <span className="home-muted">{t("home.noAgentsSub")}</span>
                </span>
                <Link href="/onboarding" className="home-btn primary">
                  {t("home.startSetup")}
                </Link>
              </div>
            </div>
          </section>
        ) : (
          <>
            <ConnectionNotices agents={shownAgents} />
            <TrialCardNotice agents={agents} />
            {first ? <FirstRunHead agent={first} /> : null}
            <div className={"circle-dashboard" + (first ? " first" : "")}>
              <div className="circle-judgment">
                {first && shown.state === "ready" && shown.now.length + shown.later.length === 0 ? null : (
                  <HomeAttention attention={shown} agents={agents} opened={opened} />
                )}
                {first ? <FirstRunSteps key={first.id} agent={first} /> : null}
              </div>
              {shownAgents.length > 0 ? (
                <>
                  {first ? (
                    <FirstRunDrawing agent={first} />
                  ) : (
                    <ContactCircle
                      agents={agents}
                      only={picked}
                      waiting={shown.state === "ready" ? shown.now : NOTHING}
                      onWaiting={(key) => setOpened((o) => ({ key, n: (o?.n ?? 0) + 1 }))}
                    />
                  )}
                  <ColumnHandle column="home" />
                </>
              ) : null}
              {first ? null : (
                <div className="circle-activity">
                  <HomeActivity agents={agents} only={picked} />
                </div>
              )}
            </div>
            <AiQuickStart key={picked?.id ?? "all"} agents={shownAgents} />
            {agents.length > 0 ? <HomeStatus agents={shownAgents} /> : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
