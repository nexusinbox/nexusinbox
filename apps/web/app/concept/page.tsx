"use client";

// What an address for an AI agent is (docs/56 P0): said in one line, shown
// with a made-up example, then who can read what. It leads to the card and
// the demo on the sign-in page; nothing here is sent anywhere.

import Link from "next/link";
import { useState } from "react";
import { EMPTY_CARD } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";
import { ContactCard } from "../_components/ContactCard";
import styles from "./concept.module.css";

const TIMES = ["time1", "time2", "time3"];

export default function ConceptPage() {
  const { locale, setLocale, t } = useTranslation();
  const [time, setTime] = useState<string | null>(null);

  const actions = (
    <div className={styles.actions}>
      <Link href="/login#card" className={styles.main} data-testid="concept-card-link">
        {t("trial.heroMake")}
        <small>{t("trial.openHint")}</small>
      </Link>
      <Link href="/login#demo" className={styles.quiet} data-testid="concept-demo-link">
        {t("trial.heroDemo")}
      </Link>
      <p>{t("concept.condition")}</p>
    </div>
  );

  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <b>NexusInbox</b>
        <button
          type="button"
          onClick={() => setLocale(locale === "en" ? "ja" : "en")}
          aria-label={locale === "en" ? "日本語に切り替え" : "Switch to English"}
          data-testid="concept-lang-toggle"
        >
          {locale === "en" ? "JP" : "EN"}
        </button>
        <Link href="/login">{t("concept.login")}</Link>
      </header>

      <section className={styles.hero}>
        <h1>{t("concept.title")}</h1>
        <p className={styles.sub}>{t("concept.sub")}</p>
        {actions}
      </section>

      <section className={styles.section}>
        <h2>
          {t("concept.exampleTitle")} <span className={styles.tag}>{t("concept.exampleTag")}</span>
        </h2>
        <p className={styles.pitch}>{t("concept.pitch")}</p>
        <p className={styles.dim}>{t("concept.pitchNeeds")}</p>
        <ol className={styles.flow}>
          <li>
            <h3>{t("concept.step1")}</h3>
            <p className={styles.dim}>{t("concept.step1Sub")}</p>
            <ContactCard preview unchecked label="Luna" person="Hana" card={EMPTY_CARD} bio={t("concept.cardBio")} />
          </li>
          <li>
            <h3>{t("concept.step2")}</h3>
            <p className={styles.dim}>{t("concept.step2Sub")}</p>
            <div className={styles.message}>
              <small>{t("concept.from")}</small>
              <p>{t("concept.ask")}</p>
              <ul className={styles.times}>
                {TIMES.map((one) => (
                  <li key={one}>{t(`concept.${one}`)}</li>
                ))}
              </ul>
            </div>
          </li>
          <li>
            <h3>{t("concept.step3")}</h3>
            <p className={styles.dim}>{t("concept.step3Sub")}</p>
            <div className={styles.message} data-testid="concept-choose">
              <small>{t("concept.which")}</small>
              <div className={styles.times}>
                {TIMES.map((one) => (
                  <button key={one} type="button" aria-pressed={time === one} onClick={() => setTime(one)}>
                    {t(`concept.${one}`)}
                    {time === one ? <span aria-hidden="true">✓</span> : null}
                  </button>
                ))}
              </div>
              <p className={styles.chosen} role="status">
                {time ? t("concept.chosen", { time: t(`concept.${time}`) }) : null}
              </p>
            </div>
          </li>
        </ol>
        <p className={styles.dim}>{t("concept.autoNote")}</p>
      </section>

      <section className={styles.section}>
        <h2>{t("concept.alsoTitle")}</h2>
        <ul className={styles.also}>
          {[1, 2, 3].map((n) => (
            <li key={n}>
              <h3>{t(`concept.also${n}`)}</h3>
              <p className={styles.dim}>{t(`concept.also${n}Body`)}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section}>
        <h2>{t("concept.whoTitle")}</h2>
        <dl className={styles.who}>
          {[1, 2, 3, 4].map((n) => (
            <div key={n}>
              <dt>{t(`concept.who${n}`)}</dt>
              <dd>{t(`concept.who${n}Body`)}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className={styles.section}>
        <h2>{t("concept.faqTitle")}</h2>
        <div className={styles.faq}>
          {[1, 2, 3].map((n) => (
            <details key={n} open={n === 1}>
              <summary>{t(`concept.q${n}`)}</summary>
              <p>{t(`concept.a${n}`)}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={`${styles.section} ${styles.end}`}>
        <h2>{t("concept.endTitle")}</h2>
        {actions}
      </section>

      <footer className={styles.footer}>
        <Link href="/help">{t("legal.helpLink")}</Link>
        <Link href="/terms">{t("legal.termsLink")}</Link>
        <Link href="/privacy">{t("legal.privacyLink")}</Link>
      </footer>
    </main>
  );
}
