"use client";

// Someone who already has an agent tried a card before signing in (docs/55):
// nothing is taken over. Said once; the tried card is gone from the tab.

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Agent } from "../../../lib/api/types";
import { useTranslation } from "../../../lib/i18n";
import { clearTrialCard, useTrialCard } from "../../../lib/onboarding/trial-card";
import { agentHref } from "../../../lib/url/agents";

export function TrialCardNotice({ agents }: { agents: Agent[] }) {
  const { t } = useTranslation();
  const trial = useTrialCard();
  const [closed, setClosed] = useState(false);
  const show = agents.length > 0 && trial !== null && typeof trial === "object";
  useEffect(() => {
    if (show) clearTrialCard();
  }, [show]);
  if (!show || closed) return null;
  return (
    <section className="home-box trial-notice" data-testid="trial-notice">
      <b>{t("trial.unusedTitle")}</b>
      <p className="home-muted">{t("trial.unusedDesc")}</p>
      <div>
        <Link href={agents.length === 1 ? agentHref(agents[0].did, "card") : "/settings/agents"} className="home-btn primary">
          {t("trial.unusedOpen")}
        </Link>
        <button type="button" className="home-btn" onClick={() => setClosed(true)}>
          {t("trial.unusedClose")}
        </button>
      </div>
    </section>
  );
}
