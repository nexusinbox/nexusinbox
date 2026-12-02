"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslation } from "../../lib/i18n";

/** Instructions stay selectable when clipboard permission is unavailable. */
export function AiQuickStart({ test = false, embedded = false }: { test?: boolean; embedded?: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const prompt = t(test ? "agentExperience.promptTest" : "agentExperience.promptDaily");
  return (
    <section className={embedded ? undefined : "agent-experience-card"} aria-label={t("agentExperience.askAi")}>
      {!embedded ? <h3>{t("agentExperience.askAi")}</h3> : null}
      <p>{t("agentExperience.aiLimits")}</p>
      <blockquote className="agent-experience-prompt">{prompt}</blockquote>
      <div className="home-acts">
        <button type="button" className="home-btn" onClick={async () => {
          try { await navigator.clipboard.writeText(prompt); setCopied(true); setFailed(false); }
          catch { setCopied(false); setFailed(true); }
        }}>{t(copied ? "agentExperience.copied" : "agentExperience.copy")}</button>
        <Link className="home-link" href="/help">{t("agentExperience.connectionHelp")}</Link>
      </div>
      {failed ? <p role="status">{t("agentExperience.copyFailed")}</p> : null}
    </section>
  );
}
