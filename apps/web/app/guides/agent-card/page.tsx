"use client";

import { useState } from "react";
import { EMPTY_CARD } from "../../../lib/agents/card";
import { useTranslation } from "../../../lib/i18n";
import { ContactCard } from "../../_components/ContactCard";
import styles from "../../_components/PublicPage.module.css";
import { GuidePage, GuideSection, GuideSteps, GuideTable, StepList } from "../GuideParts";
import { guideLink } from "../links";

export default function AgentCardGuide() {
  const { t } = useTranslation();
  // A name is each person's choice; the example starts without one.
  const [named, setNamed] = useState(false);
  return (
    <GuidePage
      guide="card"
      next={[guideLink(t, "address"), { href: "/login#demo", title: t("trial.heroDemo"), hint: t("guides.demoHint") }]}
    >
      <GuideSection title={t("guides.card.nameTitle")} example>
        <p className={styles.dim}>{t("guides.card.nameBody")}</p>
        <div className={styles.switch}>
          <button type="button" aria-pressed={!named} onClick={() => setNamed(false)}>
            {t("guides.card.nameOff")}
          </button>
          <button type="button" aria-pressed={named} onClick={() => setNamed(true)}>
            {t("guides.card.nameOn")}
          </button>
        </div>
        <div className={styles.example}>
          <ContactCard preview unchecked label="Luna" person={named ? "Hana" : null} card={EMPTY_CARD} bio={t("concept.cardBio")} />
        </div>
      </GuideSection>
      <GuideTable guide="card" rows={3} />
      <GuideSteps guide="card" />
      <GuideSection title={t("guides.card.playTitle")}>
        <p className={styles.dim}>{t("guides.card.playLead")}</p>
        <StepList guide="card" name="play" count={3} />
        <p className={`${styles.dim} ${styles.note}`}>{t("guides.card.playNote")}</p>
      </GuideSection>
    </GuidePage>
  );
}
