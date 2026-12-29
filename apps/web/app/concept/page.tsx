"use client";

// What an address for an AI agent is (docs/56 P0): said in one line, shown
// with a made-up example, then who can read what. It leads to the card and
// the demo on the sign-in page; nothing here is sent anywhere.

import { useState } from "react";
import { EMPTY_CARD } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";
import { ContactCard } from "../_components/ContactCard";
import { PageLinks, PublicPage, TryCard } from "../_components/PublicPage";
import styles from "../_components/PublicPage.module.css";
import { guideLink } from "../guides/links";

const TIMES = ["time1", "time2", "time3"];

export default function ConceptPage() {
  const { t } = useTranslation();
  const [time, setTime] = useState<string | null>(null);

  return (
    <PublicPage>
      <section className={styles.hero}>
        <h1>{t("concept.title")}</h1>
        <p className={styles.sub}>{t("concept.sub")}</p>
        <TryCard demo />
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

      <section className={styles.section}>
        <h2>{t("guides.listTitle")}</h2>
        <PageLinks links={[guideLink(t, "address"), guideLink(t, "card")]} />
      </section>

      <section className={styles.section}>
        <h2>{t("concept.meetTitle")}</h2>
        <p>{t("concept.meetBody")}</p>
        {/* Says nothing about where the visitor came from (docs/56 P2). */}
        <a className={styles.out} href="https://www.theplayroom.ai/#day-tour" target="_blank" rel="noopener noreferrer">
          {t("concept.meetLink")} <span aria-hidden="true">↗</span>
        </a>
        <p className={styles.dim}>{t("concept.meetNote")}</p>
      </section>

      <section className={`${styles.section} ${styles.end}`}>
        <h2>{t("concept.endTitle")}</h2>
        <TryCard demo />
      </section>
    </PublicPage>
  );
}
