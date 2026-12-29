"use client";

import { useTranslation } from "../../../lib/i18n";
import styles from "../../_components/PublicPage.module.css";
import { GuidePage, GuideSection, GuideSteps, GuideTable } from "../GuideParts";
import { guideLink } from "../links";

export default function AgentAddressGuide() {
  const { t } = useTranslation();
  return (
    <GuidePage
      guide="address"
      next={[guideLink(t, "card"), { href: "/help#help-ai", title: t("guides.aiTitle"), hint: t("guides.aiHint") }]}
    >
      <GuideSection title={t("guides.address.needTitle")}>
        <ul className={styles.need}>
          <li>
            <b>{t("guides.address.needed")}</b>
            <span>
              {t("guides.address.need1")}
              <small>{t("guides.address.need1Body")}</small>
            </span>
          </li>
          <li>
            <b className={styles.later}>{t("guides.address.later")}</b>
            <span>
              {t("guides.address.need2")}
              <small>{t("guides.address.need2Body")}</small>
            </span>
          </li>
        </ul>
      </GuideSection>
      <GuideSteps guide="address" />
      <GuideSection title={t("guides.address.exampleTitle")} example>
        <div className={`${styles.message} ${styles.example}`}>
          <small>{t("concept.from")}</small>
          <p>{t("guides.address.exampleText")}</p>
        </div>
        <p className={styles.dim}>{t("guides.address.exampleAfter")}</p>
      </GuideSection>
      <GuideTable guide="address" rows={2} />
    </GuidePage>
  );
}
