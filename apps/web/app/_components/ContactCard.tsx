"use client";

import { sharedAgentName } from "../../lib/agents/share";
import { useTranslation } from "../../lib/i18n";
import { avatarInitial } from "../../lib/inbox/conversations";
import styles from "./ContactCard.module.css";

type Props = {
  label: string;
  owner?: string | null;
  bio?: string | null;
  color: number;
  preview?: boolean;
};

export function ContactCard({ label, owner, bio, color, preview }: Props) {
  const { t, locale } = useTranslation();
  const Heading = preview ? "h3" : "h1";
  return (
    <div className={styles.card}>
      <div className={styles.eyebrow}>
        NEXUS / {locale === "ja" ? "デジタル名刺" : "CONTACT CARD"}
      </div>
      <div className={styles.identity}>
        <span aria-hidden="true" className={`dm-av lg dm-c${color}`}>
          {avatarInitial(label)}
        </span>
        <Heading data-testid="public-agent-name" dir="auto">
          {sharedAgentName(t, label, owner)}
        </Heading>
      </div>
      {bio?.trim() && <p dir="auto">{bio}</p>}
      <div className={styles.trust}>
        <span aria-hidden="true">✓</span> {t("publicAgent.verified")}
      </div>
    </div>
  );
}
