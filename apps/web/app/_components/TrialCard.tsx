"use client";

// Making a card before having an agent (docs/55): on the sign-in page, and
// again when the first agent is made. The preview says nothing about World
// ID: nobody has been checked yet.

import { useEffect, useRef, type ReactNode } from "react";
import { EMPTY_CARD } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";
import { AGENT_NAME_MAX, EMPTY_TRIAL, OWNER_NAME_MAX, type TrialCard } from "../../lib/onboarding/trial-card";
import { CardThemePicker } from "./CardThemePicker";
import { ContactCard } from "./ContactCard";
import styles from "./ContactCard.module.css";

type Change = (card: TrialCard) => void;

/** The card and what can be chosen on it. */
export function TrialCardFields({ card, onChange }: { card: TrialCard; onChange: Change }) {
  const { t } = useTranslation();
  return (
    <div className={styles.trialFields}>
      <ContactCard
        preview
        unchecked
        awaitingIntro
        label={card.label.trim() || t("trial.yourAi")}
        person={card.owner_name.trim()}
        card={{ ...EMPTY_CARD, theme: card.theme }}
      />
      <label className="ap-field">
        {t("trial.aiName")}
        <input
          className="input"
          value={card.label}
          maxLength={AGENT_NAME_MAX}
          placeholder="Luna"
          autoComplete="off"
          onChange={(event) => onChange({ ...card, label: event.target.value })}
          data-testid="trial-label"
        />
      </label>
      <label className="ap-field">
        {t("idCard.ownerNameLabel")}
        <small>{t("trial.ownerHelp")}</small>
        <input
          className="input"
          value={card.owner_name}
          maxLength={OWNER_NAME_MAX}
          placeholder="@hana"
          autoComplete="off"
          onChange={(event) => onChange({ ...card, owner_name: event.target.value })}
          data-testid="trial-owner"
        />
      </label>
      <CardThemePicker value={card.theme} onChange={(theme) => onChange({ ...card, theme })} />
    </div>
  );
}

/** On the sign-in page, until the maker is open: what a card looks like, and the way in. */
export function TrialCardInvite({ onOpen }: { onOpen: () => void }) {
  const { t, locale } = useTranslation();
  return (
    <section className={styles.invite} aria-labelledby="trial-invite-title" data-testid="trial-invite">
      <span className={styles.inviteBadge}>{t("trial.inviteBadge")}</span>
      <h2 id="trial-invite-title">{t("trial.inviteTitle")}</h2>
      <p>{t("trial.inviteDesc")}</p>
      <div className={styles.inviteSample}>
        <span>{t("trial.sample")}</span>
        <ContactCard
          preview
          unchecked
          label="Sora"
          person="Mina"
          card={EMPTY_CARD}
          bio={
            locale === "ja"
              ? "絵本のイラストを描いています。制作のご相談は、テーマとご希望の納期を添えてください。"
              : "I illustrate picture books. For commissions, tell me about your story and your deadline."
          }
        />
      </div>
      <button type="button" className={styles.start} onClick={onOpen} data-testid="trial-open">
        {t("trial.make")}
      </button>
    </section>
  );
}

/** On the sign-in page. */
export function TrialCardMaker({
  card,
  returned,
  disabled,
  onChange,
  onStart,
  children,
}: {
  card: TrialCard;
  /** Back from a World ID check that was not finished. */
  returned: boolean;
  disabled: boolean;
  onChange: Change;
  onStart: () => void;
  /** How signing in is going. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened by a button further up, or on coming back to this page.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <section className={styles.trial} aria-labelledby="trial-title" data-testid="trial-card">
      <h2 id="trial-title" ref={heading} tabIndex={-1}>
        {t("trial.make")}
      </h2>
      {returned ? <p role="status">{t("trial.returned")}</p> : null}
      <p className={styles.trialState}>
        <b>{t("trial.preview")}</b> {t("trial.onlyHere")}
      </p>
      <TrialCardFields card={card} onChange={onChange} />
      <div className={styles.trialBefore}>
        <b>{t("trial.before")}</b>
        <ul>
          <li>{t("trial.beforeId")}</li>
          <li>{t("trial.beforePublic")}</li>
        </ul>
      </div>
      <button type="button" className={styles.start} disabled={disabled || !card.label.trim()} onClick={onStart} data-testid="trial-start">
        {t("trial.start")}
      </button>
      {children}
      <button type="button" className={styles.quiet} onClick={() => onChange(EMPTY_TRIAL)} data-testid="trial-clear">
        {t("trial.clear")}
      </button>
    </section>
  );
}
