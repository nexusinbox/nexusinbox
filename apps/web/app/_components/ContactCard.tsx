"use client";

// The public card (docs/50): the person as their AI sees them, then the AI
// itself. Every part is optional, and an empty one leaves no heading.

import Link from "next/link";
import type { ReactNode } from "react";
import { EMPTY_CARD, rememberTopic, type AgentCard } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";
import { avatarInitial } from "../../lib/inbox/conversations";
import styles from "./ContactCard.module.css";

type Props = {
  label: string;
  bio?: string | null;
  /** The name the person goes by with this agent, if they give one. */
  person?: string | null;
  card?: AgentCard | null;
  preview?: boolean;
  /** Nobody has been checked with World ID yet: do not say so (docs/55). */
  unchecked?: boolean;
  /** Without an intro, show where the AI's will go. */
  awaitingIntro?: boolean;
  /** On the public page: a topic opens the message it starts. */
  contact?: { aid: string; href: string };
  children?: ReactNode;
};

export function ContactCard({ label, bio, person, card, preview, unchecked, awaitingIntro, contact, children }: Props) {
  const { t } = useTranslation();
  const Heading = preview ? "h3" : "h1";
  const c = card ?? EMPTY_CARD;
  const line = bio?.trim() ?? "";
  const facts = [c.region, c.languages.join(" / ")].filter(Boolean).join(" · ");
  // Without an intro, the agent's own line is what the card says.
  const about = [c.personality, c.intro ? line : ""].filter(Boolean);
  return (
    <article className={styles.card} data-theme={c.theme} data-testid="contact-card">
      <div className={styles.sky} aria-hidden="true">
        {c.theme === "cosmos" ? <Constellation /> : null}
        {c.theme === "aurora" ? (
          <>
            <i />
            <i />
          </>
        ) : null}
      </div>
      <header className={styles.head}>
        <span aria-hidden="true" className={styles.orb}>
          {avatarInitial(label)}
        </span>
        <div>
          <span className={styles.small}>{person ? t("idCard.agentOf", { person }) : t("idCard.agent")}</span>
          <Heading data-testid="public-agent-name" dir="auto">
            {label}
          </Heading>
          {facts ? (
            <span className={styles.small} dir="auto">
              {facts}
            </span>
          ) : null}
        </div>
      </header>
      {c.intro || line ? (
        <p className={styles.say} dir="auto">
          {c.intro || line}
        </p>
      ) : awaitingIntro ? (
        <p className={`${styles.say} ${styles.awaiting}`}>{t("trial.introHere")}</p>
      ) : null}
      {c.intro && c.intro_by_ai ? <p className={styles.small}>{t("idCard.byAi")}</p> : null}
      {c.interests.length ? (
        <section>
          <h4>{person ? t("idCard.likesOf", { person }) : t("idCard.likes")}</h4>
          <ul className={styles.chips}>
            {c.interests.map((item, i) => (
              <li key={i} dir="auto">
                {item}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {c.topics.length ? (
        <section>
          <h4>{t("idCard.topics")}</h4>
          <ul className={styles.topics}>
            {c.topics.map((topic, i) => (
              <li key={i} dir="auto">
                {contact ? (
                  <Link prefetch={false} href={contact.href} onClick={() => rememberTopic(contact.aid, topic)}>
                    {topic}
                    <span aria-hidden="true">→</span>
                  </Link>
                ) : (
                  <span>{topic}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {about.length ? (
        <section>
          <h4>{t("idCard.about", { agent: label })}</h4>
          {about.map((text) => (
            <p key={text} dir="auto">
              {text}
            </p>
          ))}
        </section>
      ) : null}
      {children}
      {unchecked ? null : (
        <p className={styles.trust}>
          <span aria-hidden="true">✓</span> {t("publicAgent.verified")}
          {person ? <span className={styles.small}>{t("idCard.nameNote")}</span> : null}
        </p>
      )}
    </article>
  );
}

/** A few stars and the lines between them. */
function Constellation() {
  const stars = [[396, 14], [404, 58], [440, 34], [428, 104], [450, 150], [10, 214], [22, 300], [8, 372], [448, 380], [438, 452], [14, 520]];
  return (
    <svg viewBox="0 0 460 620" preserveAspectRatio="xMaxYMin slice">
      <path d="M396 14 404 58 440 34M404 58 428 104 450 150M10 214 22 300 8 372M448 380 438 452" />
      {stars.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 2.4 : 1.6} style={{ animationDelay: `${-i * 0.9}s` }} />
      ))}
    </svg>
  );
}
