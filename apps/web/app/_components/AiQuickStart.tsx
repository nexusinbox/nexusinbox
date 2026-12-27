"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { needsMeRequest } from "../../lib/agents/ai-requests";
import { useAgentCredentialsQuery, useOAuthGrantsQuery } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { onboardingHref } from "../../lib/onboarding/flow";
import { usableGrants } from "../../lib/onboarding/grant";
import { agentComputers } from "../../lib/onboarding/guide-computer";
import { AskAi } from "./AskAi";

/**
 * Home's one request to the person's own AI (docs/54 P1-1): what in the
 * newest messages needs them. An AI reads through a computer of the agent,
 * so without one there is only the way to connect it, and a setup left
 * before the AI was allowed can be picked up again.
 */
export function AiQuickStart({ agents }: { agents: Agent[] }) {
  const { t } = useTranslation();
  const credentialsQuery = useAgentCredentialsQuery();
  const grantsQuery = useOAuthGrantsQuery();
  const [picked, setPicked] = useState("");
  const fold = (title: string, body: ReactNode, open = false) => (
    <details className="agent-experience-card" open={open}>
      <summary>{title}</summary>
      {body}
    </details>
  );
  const askTitle = t("agentExperience.askAi");
  if (agents.length === 0 || credentialsQuery.isPending || grantsQuery.isPending) return fold(askTitle, null);

  // When this could not be looked up, offer the request rather than hide it.
  const connected = credentialsQuery.data
    ? agents.filter((a) => agentComputers(credentialsQuery.data.credentials, a.aid).length > 0)
    : agents;
  if (connected.length === 0) {
    return fold(
      t("askMyAi.connectFold"),
      <section data-testid="ask-connect">
        <h3 className="ask-my-ai">{t("askMyAi.connectTitle")}</h3>
        <p className="ask-my-ai-sub">{t("askMyAi.connectDesc")}</p>
        <div className="ask-ai-row">
          <Link
            className="btn primary"
            href={agents.length === 1 ? onboardingHref({ agent: agents[0].id, ai: "claude_code" }) : "/settings/agents"}
          >
            {t("askMyAi.connect")}
          </Link>
        </div>
      </section>,
    );
  }

  const pick = (label: string, chosen: Agent | null) => (
    <label className="ask-my-ai-pick">
      {label}
      <select value={chosen?.id ?? ""} onChange={(event) => setPicked(event.target.value)}>
        <option value="">{t("askMyAi.pickOne")}</option>
        {connected.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
    </label>
  );

  // Nothing allowed is known only when both lists could be read. An AI on
  // the computer itself leaves no permission here, so this alone does not
  // say a setup is unfinished; having turned cloud AIs on does.
  const notAllowed = (agent: Agent) =>
    credentialsQuery.data !== undefined &&
    grantsQuery.data !== undefined &&
    usableGrants(grantsQuery.data.grants, agentComputers(credentialsQuery.data.credentials, agent.aid), agent.aid).length === 0;
  const halfway = (agent: Agent) =>
    notAllowed(agent) && agentComputers(credentialsQuery.data?.credentials, agent.aid).some((c) => c.cloud_access);
  const continueHref = (agent: Agent) => onboardingHref({ agent: agent.id, ai: "claude_code" });
  if (connected.every(halfway)) {
    const several = connected.length > 1;
    const next = several ? (connected.find((a) => a.id === picked) ?? null) : connected[0];
    return fold(
      t("askMyAi.connectFold"),
      <section data-testid="ask-continue">
        <h3 className="ask-my-ai">{t("askMyAi.continueTitle")}</h3>
        <p className="ask-my-ai-sub">
          {several ? t("askMyAi.continueSeveral") : t("askMyAi.continueDesc", { agent: connected[0].label })}
        </p>
        {several ? pick(t("askMyAi.continuePick"), next) : null}
        <div className="ask-ai-row">
          {next ? (
            <Link className="btn primary" href={continueHref(next)}>
              {t("askMyAi.continue")}
            </Link>
          ) : (
            <button type="button" className="btn primary" disabled>
              {t("askMyAi.continue")}
            </button>
          )}
        </div>
      </section>,
      true,
    );
  }

  const target = connected.length === 1 ? connected[0] : (connected.find((a) => a.id === picked) ?? null);
  const text = target ? needsMeRequest(t, target.aid) : null;
  return fold(
    askTitle,
    <section data-testid="ask-needs-me">
      <h3 className="ask-my-ai">{t("askMyAi.needsMe")}</h3>
      {connected.length > 1 ? pick(t("askMyAi.pick"), target) : null}
      {target && text ? (
        <>
          <p className="ask-my-ai-sub">{t("askMyAi.needsMeDesc", { agent: target.label })}</p>
          <AskAi key={target.id} text={text} label={t("aiRequest.copy")} primary testId="ask-needs-me-copy" />
          <p className="ask-my-ai-sub">{t("askMyAi.limit", { section: t("home.attention.title") })}</p>
          {notAllowed(target) ? (
            <p className="ask-my-ai-sub">
              {t("askMyAi.notYet")} <Link href={continueHref(target)}>{t("askMyAi.continue")}</Link>
            </p>
          ) : null}
        </>
      ) : (
        <div className="ask-ai-row">
          <button type="button" className="btn primary" disabled>
            {t("aiRequest.copy")}
          </button>
        </div>
      )}
      <Link className="home-link" href="/help">
        {t("agentExperience.connectionHelp")}
      </Link>
    </section>,
  );
}
