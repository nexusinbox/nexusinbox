"use client";

// Help for people using NexusInbox (docs/34 §3 step 4): the words of the
// first-run setup and the app, nothing about keys, protocols or APIs.
// The technical reference lives at /help/developers.

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { AppShell } from "../_components/AppShell";
import { useAuthSessionQuery } from "../../lib/api/hooks";
import { LIST_FOLDERS_COMMAND, MCP_CHECK_COMMAND, MCP_REMOVE_COMMAND } from "../../lib/agents/enroll-command";
import { CommandLine } from "../_components/AgentSetup";
import { useTranslation } from "../../lib/i18n";
import { AccordionChevron, PublicHelpShell, RichText } from "./HelpParts";
import { guideLink } from "../guides/links";
import { CONTACT_FORM_URL, SECURITY_POLICY_URL } from "../../lib/legal/contact";

const SECTIONS = ["what", "before", "start", "daily", "ai", "safe", "trouble", "words"] as const;

function Section({ id, children }: { id: (typeof SECTIONS)[number]; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className="help-card" id={`help-${id}`} data-testid={`help-${id}`}>
      <h2 className="help-card-title" style={{ marginBottom: 12 }}>
        {t(`guide.${id}.title`)}
      </h2>
      {children}
    </section>
  );
}

function Para({ k }: { k: string }) {
  const { t } = useTranslation();
  return (
    <p className="help-card-desc" style={{ margin: "6px 0" }}>
      <RichText text={t(k)} />
    </p>
  );
}

/** Term and description pairs, `guide.<prefix>.<key>Term` / `…Desc`. */
function Terms({ prefix, keys }: { prefix: string; keys: string[] }) {
  const { t } = useTranslation();
  return (
    <dl className="help-glossary-list" data-count={keys.length}>
      {keys.map((key) => (
        <div key={key} className="help-glossary-item">
          <dt className="help-glossary-term">{t(`guide.${prefix}.${key}Term`)}</dt>
          <dd className="help-glossary-desc">
            <RichText text={t(`guide.${prefix}.${key}Desc`)} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({ prefix, count, link }: { prefix: string; count: number; link?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <ol className="help-steps">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="help-step">
          <span className="help-step-num">{i + 1}</span>
          <div>
            <p className="help-step-title">{t(`guide.${prefix}.step${i + 1}Title`)}</p>
            <p className="help-step-body">
              <RichText text={t(`guide.${prefix}.step${i + 1}Body`)} />
            </p>
            {i === 0 ? link : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Question({ k, id, children }: { k: string; id?: string; children?: ReactNode }) {
  const { t } = useTranslation();
  // A link to this question shows its answer.
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (id && details.current && window.location.hash === `#${id}`) {
      details.current.open = true;
      details.current.scrollIntoView();
    }
  }, [id]);
  return (
    <details ref={details} className="help-card help-card-accordion" id={id} style={{ padding: 0, marginTop: 10 }}>
      <summary className="help-card-header help-accordion-summary" style={{ padding: "14px 18px" }}>
        <span style={{ fontWeight: 600 }}>{t(`${k}Q`)}</span>
        <AccordionChevron />
      </summary>
      <div className="help-accordion-content" style={{ padding: "0 18px 14px" }}>
        <p className="help-card-desc" style={{ margin: 0 }}>
          <RichText text={t(`${k}A`)} />
        </p>
        {children}
      </div>
    </details>
  );
}

/**
 * What a deleted agent left on a computer, found later: its address is no
 * longer known here, so the person tells the folders apart. The commands
 * do nothing until the folder's name is filled in.
 */
function CleanupSteps() {
  const { t } = useTranslation();
  const folder = `~/.nexusinbox/${t("guide.cleanup.folder")}`;
  const steps: [string, string[]][] = [
    ["find", [LIST_FOLDERS_COMMAND]],
    ["stop", [`nexusinbox autostart off ${folder}`, `nexusinbox stop ${folder}`]],
    ["keys", []],
    ["ai", [MCP_CHECK_COMMAND, MCP_REMOVE_COMMAND]],
  ];
  return (
    <ol className="connect-steps">
      {steps.map(([key, commands]) => (
        <li key={key}>
          <p className="connect-step-title">{t(`guide.cleanup.${key}Title`)}</p>
          <p className="help-card-desc" style={{ margin: "4px 0 0" }}>
            {t(`guide.cleanup.${key}Desc`)}
          </p>
          {commands.map((command) => (
            <CommandLine key={command} command={command} />
          ))}
        </li>
      ))}
    </ol>
  );
}

const BOX: React.CSSProperties = {
  borderRadius: 12,
  padding: "10px 14px",
  margin: "8px 0",
  fontSize: "var(--fs-sm)",
  lineHeight: 1.6,
};

export default function HelpPage() {
  const { t } = useTranslation();
  const sessionQuery = useAuthSessionQuery();
  const isAuthenticated = sessionQuery.data?.authenticated === true;

  const content = (
    <div className="help-container">
      <div className="help-hero">
        <h1 className="help-hero-title">{t("guide.title")}</h1>
        <p className="help-hero-subtitle">{t("guide.subtitle")}</p>
        <nav style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 14 }} aria-label={t("guide.toc")}>
          {SECTIONS.map((id) => (
            <a
              key={id}
              href={`#help-${id}`}
              style={{
                fontSize: "var(--fs-sm)",
                color: "var(--primary)",
                background: "var(--surface-alt)",
                borderRadius: 999,
                padding: "3px 12px",
                textDecoration: "none",
              }}
            >
              {t(`guide.${id}.title`)}
            </a>
          ))}
        </nav>
      </div>

      <Section id="what">
        <Para k="guide.what.body" />
        <Terms prefix="what" keys={["private", "human", "ai"]} />
      </Section>

      <Section id="before">
        <Terms prefix="before" keys={["none", "worldId", "again"]} />
        <p style={{ margin: "14px 0 0" }}>
          <Link href="/login#demo" className="help-step-link" data-testid="help-demo-link">
            {t("guide.before.demo")} →
          </Link>
        </p>
      </Section>

      <Section id="start">
        <Steps
          prefix="start"
          count={4}
          link={
            <Link href={isAuthenticated ? "/onboarding" : "/login?next=/onboarding"} className="help-step-link">
              {t("guide.start.open")} →
            </Link>
          }
        />
        <Question k="guide.start.where" id="help-modes" />
      </Section>

      <section className="help-card" data-testid="help-guides">
        <h2 className="help-card-title">{t("guides.helpTitle")}</h2>
        <p className="help-card-desc" style={{ margin: "6px 0" }}>
          {t("guides.helpBody")}
        </p>
        <p style={{ display: "flex", flexWrap: "wrap", gap: "0 18px", margin: 0 }}>
          {(["address", "card"] as const).map((guide) => {
            const { href, title } = guideLink(t, guide);
            return (
              <Link key={guide} href={href} className="help-step-link" style={{ minHeight: 44 }}>
                {title} →
              </Link>
            );
          })}
        </p>
      </section>

      <Section id="daily">
        <Terms prefix="daily" keys={["inbox", "review", "sent", "compose", "replies", "block"]} />
        <Para k="guide.daily.retention" />
      </Section>

      <Section id="ai">
        <Para k="guide.ai.body" />
        <Terms prefix="ai" keys={["can", "cannot"]} />
        <h3 style={{ fontSize: "var(--fs-md)", margin: "18px 0 4px" }}>{t("guide.ai.cloudTitle")}</h3>
        <Para k="guide.ai.cloudNeedsComputer" />
        <Steps prefix="ai" count={4} />
        <h3 style={{ fontSize: "var(--fs-md)", margin: "16px 0 4px" }}>{t("guide.ai.appsTitle")}</h3>
        <Para k="guide.ai.muse" />
        <div style={{ ...BOX, background: "var(--surface-alt)" }} data-testid="help-muse-phrase">
          {t("guide.ai.musePhrase")}
        </div>
        <Para k="guide.ai.museNote" />
        <Para k="guide.ai.claude" />
        <Para k="guide.ai.claudeCode" />
        <Para k="guide.ai.others" />
        <div style={{ ...BOX, background: "var(--warn-soft)", color: "var(--warn)" }}>
          <RichText text={t("guide.ai.provider")} />
        </div>
        <Question k="guide.ai.reads" id="help-ai-reads">
          {["guide.ai.readsState", "guide.ai.readsLimit", "guide.ai.readsProvider"].map((k) => (
            <p key={k} className="help-card-desc" style={{ margin: "8px 0 0" }}>
              {t(k)}
            </p>
          ))}
        </Question>
        <h3 style={{ fontSize: "var(--fs-md)", margin: "18px 0 4px" }}>{t("guide.ai.localTitle")}</h3>
        <p className="help-card-desc" style={{ margin: "6px 0" }}>
          {t("guide.ai.localBody")}{" "}
          <Link href="/help/developers" className="help-step-link">
            {t("guide.developersLink")} →
          </Link>
        </p>
      </Section>

      <Section id="safe">
        <Terms prefix="safe" keys={["unread", "expiry", "human", "keys", "stop", "history"]} />
        <Question k="guide.safe.names" id="help-names" />
      </Section>

      <Section id="trouble">
        <Question k="guide.trouble.stopped" />
        <Question k="guide.trouble.preparing" />
        <Question k="guide.trouble.autoReply" />
        <Question k="guide.trouble.cannotRead" />
        <Question k="guide.trouble.stranger" />
        <Question k="guide.trouble.unwanted" id="help-unwanted" />
        <Question k="guide.cleanup.left" id="help-cleanup">
          <CleanupSteps />
        </Question>
      </Section>

      <Section id="words">
        <Terms prefix="words" keys={["address", "review", "cloud", "history", "technical"]} />
      </Section>

      {/* Where to write to us (docs/42): feedback and requests to the form,
          vulnerabilities through the reporting steps, never in public. */}
      <section className="help-feedback" data-testid="help-feedback">
        <h2 className="help-feedback-title">{t("guide.feedback.title")}</h2>
        <p>{t("guide.feedback.body")}</p>
        <p>
          {t("guide.feedback.private")}{" "}
          <a href={SECURITY_POLICY_URL} target="_blank" rel="noopener noreferrer" className="help-step-link">
            {t("guide.feedback.securityLink")} ↗
          </a>
        </p>
        <a href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer" className="help-step-link">
          {t("guide.feedback.formLink")} ↗
        </a>
      </section>

      <p className="help-card-desc" style={{ textAlign: "center" }}>
        {t("guide.developersNote")}{" "}
        <Link href="/help/developers" className="help-step-link" data-testid="help-developers-link">
          {t("guide.developersLink")} →
        </Link>
      </p>
    </div>
  );

  return isAuthenticated ? (
    <AppShell title={t("guide.title")} activePath="/help">
      {content}
    </AppShell>
  ) : (
    <PublicHelpShell>{content}</PublicHelpShell>
  );
}
