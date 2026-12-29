"use client";

// The frame of the pages that explain NexusInbox to someone who has not
// signed in (docs/56): /concept and the guides.

import Link from "next/link";
import type { ReactNode } from "react";
import { useTranslation } from "../../lib/i18n";
import styles from "./PublicPage.module.css";

export function PublicPage({ guide, children }: { guide?: boolean; children: ReactNode }) {
  const { locale, setLocale, t } = useTranslation();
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
      {children}
      <footer className={styles.footer}>
        {guide ? <Link href="/concept">{t("legal.conceptLink")}</Link> : null}
        <Link href="/help">{t("legal.helpLink")}</Link>
        <Link href="/terms">{t("legal.termsLink")}</Link>
        <Link href="/privacy">{t("legal.privacyLink")}</Link>
      </footer>
    </main>
  );
}

/** The one main action, and what a real address takes. */
export function TryCard({ demo }: { demo?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={styles.actions}>
      <Link href="/login#card" className={styles.main} data-testid="concept-card-link">
        {t("trial.heroMake")}
        <small>{t("trial.openHint")}</small>
      </Link>
      {demo ? (
        <Link href="/login#demo" className={styles.quiet} data-testid="concept-demo-link">
          {t("trial.heroDemo")}
        </Link>
      ) : null}
      <p>{t("concept.condition")}</p>
    </div>
  );
}

export type PageLink = { href: string; title: string; hint: string };

export function PageLinks({ links }: { links: PageLink[] }) {
  return (
    <ul className={styles.links}>
      {links.map(({ href, title, hint }) => (
        <li key={href}>
          <Link href={href}>
            <span>
              {title}
              <small>{hint}</small>
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
