"use client";

// What the guides have in common (docs/56 P1). Each one answers its question
// first, then shows an example, steps, where people get stuck, and one next
// action. `guides.<guide>.*` holds the words.

import type { ReactNode } from "react";
import { useTranslation } from "../../lib/i18n";
import { PageLinks, PublicPage, TryCard, type PageLink } from "../_components/PublicPage";
import styles from "../_components/PublicPage.module.css";

type Guide = "address" | "card";

export function GuideSection({ title, example, children }: { title: string; example?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section className={styles.section}>
      <h2>
        {title} {example ? <span className={styles.tag}>{t("concept.exampleTag")}</span> : null}
      </h2>
      {children}
    </section>
  );
}

/** Numbered steps: `guides.<guide>.<name>1`, `<name>1Body` and so on. */
export function StepList({ guide, name, count }: { guide: Guide; name: string; count: number }) {
  const { t } = useTranslation();
  // The choice is named as the setup names it.
  const manual = t("firstRun.replies.manualTitle");
  return (
    <ol className={styles.steps}>
      {Array.from({ length: count }, (_, i) => `guides.${guide}.${name}${i + 1}`).map((key) => (
        <li key={key}>
          <h3>{t(key)}</h3>
          <p>{t(`${key}Body`, { manual })}</p>
        </li>
      ))}
    </ol>
  );
}

export function GuideSteps({ guide }: { guide: Guide }) {
  const { t } = useTranslation();
  return (
    <GuideSection title={t(`guides.${guide}.stepsTitle`)}>
      <StepList guide={guide} name="step" count={4} />
    </GuideSection>
  );
}

export function GuideTable({ guide, rows }: { guide: Guide; rows: number }) {
  const { t } = useTranslation();
  return (
    <GuideSection title={t(`guides.${guide}.tableTitle`)}>
      <dl className={styles.who}>
        {Array.from({ length: rows }, (_, i) => (
          <div key={i}>
            <dt>{t(`guides.${guide}.row${i + 1}`)}</dt>
            <dd>{t(`guides.${guide}.row${i + 1}Body`)}</dd>
          </div>
        ))}
      </dl>
    </GuideSection>
  );
}

export function GuidePage({ guide, next, children }: { guide: Guide; next: PageLink[]; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <PublicPage guide>
      <article className={styles.guide} data-testid={`guide-${guide}`}>
        <p className={styles.dim}>{t("guides.label")}</p>
        <h1>{t(`guides.${guide}.title`)}</h1>
        <p className={styles.answer}>{t(`guides.${guide}.answer`)}</p>
        {children}
        <GuideSection title={t("guides.tripTitle")}>
          <ul className={styles.trip}>
            {[1, 2, 3].map((n) => (
              <li key={n}>
                <h3>{t(`guides.${guide}.trip${n}`)}</h3>
                <p>{t(`guides.${guide}.trip${n}Body`)}</p>
              </li>
            ))}
          </ul>
        </GuideSection>
        <section className={`${styles.section} ${styles.end}`}>
          <h2>{t("guides.tryTitle")}</h2>
          <TryCard />
        </section>
        <GuideSection title={t("guides.nextTitle")}>
          <PageLinks links={next} />
        </GuideSection>
      </article>
    </PublicPage>
  );
}
