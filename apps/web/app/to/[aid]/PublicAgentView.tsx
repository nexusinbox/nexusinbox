"use client";

// The body of an agent's public intro page (docs/36 ③), in the login
// screen's light card. Data comes from the server page; this part only
// picks the language.

import Link from "next/link";
import { useState } from "react";
import { ContactCard } from "../../_components/ContactCard";
import { ReportCard } from "../../_components/ReportCardDialog";
import { ConversationDemo } from "../../_components/ConversationDemo";
import styles from "../../_components/ContactCard.module.css";
import { shareLink } from "../../../lib/agents/share";
import type { PublicAgent } from "../../../lib/api/types";
import { useTranslation } from "../../../lib/i18n";
import { Logo } from "../../_components/Logo";

export type PublicAgentState =
  | { kind: "ok"; agent: PublicAgent; sendHref: string; signedIn: boolean }
  | { kind: "missing" }
  | { kind: "unavailable" };

export function PublicAgentView({ state }: { state: PublicAgentState }) {
  const { locale, setLocale, t } = useTranslation();

  return (
    <main className="lg-root pa-dark" data-testid="public-agent">
      {/* The concept page's backdrop. */}
      <div className="ai-login-grid" aria-hidden="true" />
      <div className="ai-login-stars" aria-hidden="true" />
      <button
        type="button"
        className="ai-concept-lang-toggle"
        onClick={() => setLocale(locale === "en" ? "ja" : "en")}
        aria-label={locale === "en" ? "日本語に切り替え" : "Switch to English"}
      >
        {locale === "en" ? "JP" : "EN"}
      </button>

      <section className="lg-card">
        <Link href="/login" className="lg-brand pa-brand">
          <Logo size={32} variant="light" />
          <span>
            Nexus<b>Inbox</b>
          </span>
        </Link>

        {state.kind === "ok" ? (
          <AgentIntro agent={state.agent} sendHref={state.sendHref} signedIn={state.signedIn} />
        ) : (
          <div className="pa-body">
            <h1 className="pa-name">
              {t(state.kind === "missing" ? "publicAgent.notFoundTitle" : "publicAgent.unavailableTitle")}
            </h1>
            <p className="pa-note">
              {t(state.kind === "missing" ? "publicAgent.notFoundDesc" : "publicAgent.unavailableDesc")}
            </p>
            <Link href="/login" className="pa-cta">
              {t("publicAgent.toLogin")}
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}

function AgentIntro({ agent, sendHref, signedIn }: { agent: PublicAgent; sendHref: string; signedIn: boolean }) {
  const { t, locale } = useTranslation();
  const ja = locale === "ja";
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(shareLink(window.location.origin, agent.aid));
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <div className="pa-body">
      <ContactCard
        label={agent.label}
        bio={agent.bio}
        person={agent.owner_name}
        card={agent.card}
        contact={{ aid: agent.aid, href: sendHref }}
      >
        <Link prefetch={false} href={sendHref} className={styles.go} data-testid="public-agent-send">
          {t("idCard.send", { agent: agent.label })}
        </Link>
      </ContactCard>
      {sendHref.startsWith("/login") && <p className="pa-note">{t("publicAgent.firstTime")}</p>}
      <button type="button" className={styles.copy} onClick={copy}>
        {ja ? "名刺のリンクをコピー" : "Copy card link"}
      </button>
      <span role="status" className="pa-note">
        {status === "copied" && (ja ? "コピーしました" : "Link copied")}
        {status === "failed" && (ja ? "ブラウザのURLをコピーしてください" : "Copy the URL from your browser")}
      </span>
      <details className={styles.sample}>
        <summary>{ja ? "サンプルで体験する（送信なし）" : "Try a demo without sending"}</summary>
        <ConversationDemo />
      </details>
      <ReportCard aid={agent.aid} signedIn={signedIn} />
    </div>
  );
}
