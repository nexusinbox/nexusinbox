"use client";

// The end of the first-run guide offers a card written by the person's own
// AI (docs/54 §3). It only leads to the card's own screen: nothing is
// written or published from here.

import Link from "next/link";
import { useEffect, useState } from "react";
import { isBlank, loadCardDraft } from "../../lib/agents/card";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { agentHref } from "../../lib/url/agents";

type CardState = "public" | "draft" | "design" | "none";

/**
 * Whether the agent has a card: public, begun in this browser, only its
 * design chosen (docs/55), or none. Null until looked up.
 */
export function useCardState(agent: Agent | undefined): CardState | null {
  const [state, setState] = useState<CardState | null>(null);
  useEffect(() => {
    if (!agent) return;
    const draft = loadCardDraft(agent.id);
    setState(agent.share_enabled ? "public" : !draft ? "none" : isBlank(draft) ? "design" : "draft");
  }, [agent]);
  return state;
}

export function CardInvite({ did, lead }: { did: string; /** The main thing to do here: with a sample. */ lead: boolean }) {
  const { t } = useTranslation();
  return (
    <section className={"card-invite" + (lead ? "" : " quiet")} data-testid="card-invite">
      {lead ? (
        <div className="card-sample" data-testid="card-sample">
          <span className="card-sample-tag">{t("firstRun.card.sample")}</span>
          <div>
            <span className="card-sample-orb" aria-hidden="true">
              L
            </span>
            <p>
              <small>{t("idCard.agent")}</small>
              <b>Luna</b>
            </p>
          </div>
          <p>{t("firstRun.card.sampleText")}</p>
        </div>
      ) : null}
      <h3>{t("firstRun.card.title")}</h3>
      <p>{t("firstRun.card.desc")}</p>
      <Link href={agentHref(did, "card")} className={lead ? "btn primary" : "btn"} data-testid="card-invite-go">
        {t("firstRun.card.go")}
      </Link>
    </section>
  );
}
