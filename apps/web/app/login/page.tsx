"use client";

import { ConversationDemo } from "../_components/ConversationDemo";
import { BANNED_FLAG } from "../../lib/account/restriction";
import { CONTACT_FORM_URL } from "../../lib/legal/contact";
import { TrialCardInvite, TrialCardMaker } from "../_components/TrialCard";
import { clearTrialCard, EMPTY_TRIAL, keepTrialCard, readTrialCard, updateTrialCard } from "../../lib/onboarding/trial-card";

// /login hosts the auth entry point but does NOT load @worldcoin/idkit.
// The IDKit widget is isolated in the /login/idkit sub-route and
// embedded here via a same-origin iframe. Keeping IDKit out of this
// file means the CSP for /login can omit 'unsafe-eval', so an XSS
// here cannot bootstrap arbitrary JS via Function()/eval().
//
// This is **main-document CSP isolation** + **route-level isolation**,
// not origin isolation — parent and child share app.nexusinbox.ai.
// The security boundary against spoofed auth messages is the
// postMessage handler below (origin + source + type prefix), not
// anything about where the child was rendered.
//
// See /Users/mizumoto/.claude/plans/atomic-booping-umbrella.md for
// the isolation design and docs/18_production_bootstrap_runbook.md
// §10.3 for the original WalletConnect eval footgun.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation, type Locale } from "../../lib/i18n";
import { defaultApiClient } from "../../lib/api/client";
import { isReauth, sanitiseNextPath, uncheckedPath, withPairingHash } from "../../lib/url/next-path";

// Message contract between the iframe (`/login/idkit`) and this
// page. Keep the keys flat and serialisable — postMessage cannot
// carry Errors, refs, or functions.
type IdkitIncomingMessage =
  | { type: "idkit/auth-success" }
  | { type: "idkit/auth-error"; messageKey: string; messageParams?: Record<string, string | number> }
  | { type: "idkit/auth-cancelled" };

function isIdkitMessage(data: unknown): data is IdkitIncomingMessage {
  if (!data || typeof data !== "object") return false;
  const maybe = data as { type?: unknown };
  return typeof maybe.type === "string" && maybe.type.startsWith("idkit/");
}

function BannedDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} className="ic-dialog" aria-labelledby="banned-title" data-testid="login-banned" onCancel={(event) => {
      event.preventDefault();
      onClose();
    }}>
      <h2 id="banned-title">{t("restriction.login.title")}</h2>
      <p>{t("restriction.login.body")}</p>
      <p>{t("restriction.login.ask")}</p>
      <div className="dm-btns">
        <button type="button" className="dm-btn accent" onClick={onClose}>
          {t("restriction.close")}
        </button>
        <a className="dm-btn" href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer">
          {t("nav.feedback")} ↗
        </a>
      </div>
    </dialog>
  );
}

export default function LoginPage() {
  const { locale, setLocale, t } = useTranslation();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const finalizingRef = useRef(false);

  const toggleLocale = () => {
    const next: Locale = locale === "en" ? "ja" : "en";
    setLocale(next);
  };

  const [statusText, setStatusText] = useState<string>("");
  const [iframeVisible, setIframeVisible] = useState(false);
  const [nextPath, setNextPath] = useState("/");
  const signedInRef = useRef(false);
  // A repeated World ID check, not a first visit: only what it is for.
  const reauth = isReauth(useSearchParams().toString());
  const [stillSignedIn, setStillSignedIn] = useState(false);
  // The card being tried (docs/55): in this page only, until the person goes
  // on to the World ID check with it.
  const [trial, setTrial] = useState(EMPTY_TRIAL);
  const [making, setMaking] = useState(false);
  const [trialReturned, setTrialReturned] = useState(false);
  const wentWithCard = useRef(false);
  const [decided, setDecided] = useState(false);
  useEffect(() => {
    // Sent here to make a card (docs/56). Someone signed in goes on to Home below.
    if (window.location.hash === "#card" && !isReauth(window.location.search)) setMaking(true);
    // On a phone the check is another page, and giving it up opens this one anew.
    const kept = readTrialCard();
    if (!kept || kept === "late") return;
    setTrial(kept);
    setTrialReturned(true);
    setMaking(true);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = sanitiseNextPath(params.get("next"));
    setNextPath(next);
    // Already signed in: go on. A link opened from another app (a QR code
    // read by the camera) can arrive without the SameSite=Strict session
    // cookie, so the server sent it here; this request is same-site and
    // carries the cookie.
    let cancelled = false;
    void defaultApiClient
      .getAuthSession()
      .then((session) => {
        if (!cancelled && session.authenticated) {
          // A fresh World ID check was asked for: do not skip it.
          if (isReauth(window.location.search)) {
            setStillSignedIn(true);
            return;
          }
          // Came for the demo (docs/48): stay, and let the button go on.
          if (window.location.hash === "#demo") {
            signedInRef.current = true;
            return;
          }
          window.location.replace(withPairingHash(next, window.location.hash));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const redirectToNext = useCallback(() => {
    // Hard navigation so any iframe / modal state is blown away. The
    // finalizingRef guard prevents double-fire from overlapping
    // onSuccess / handleVerify postMessages (IDKit sends both).
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    // A pairing link (docs/40 §17.4) keeps its part after `#` through the
    // sign-in redirect; carry it on to /pair, which reads it.
    window.location.assign(withPairingHash(nextPath, window.location.hash));
  }, [nextPath]);

  // A ban refused the sign-in (docs/51 §5). On phones the World ID page
  // comes back here as a new page, so it leaves word in the tab.
  const [banned, setBanned] = useState(false);
  const readBanned = useCallback(() => {
    try {
      if (sessionStorage.getItem(BANNED_FLAG)) setBanned(true);
      sessionStorage.removeItem(BANNED_FLAG);
    } catch {
      // No storage: the status line says it.
    }
  }, []);
  useEffect(readBanned, [readBanned]);

  const closeIframe = useCallback(() => {
    setIframeVisible(false);
  }, []);

  // postMessage listener. Registered once for the lifetime of the
  // page; gates on origin + source + message shape so extensions
  // and cross-frame noise don't drive our state machine.
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return;
      if (!isIdkitMessage(event.data)) return;

      const msg = event.data;
      switch (msg.type) {
        case "idkit/auth-success": {
          setStatusText(t("auth.statusSuccess"));
          setIframeVisible(false);
          redirectToNext();
          return;
        }
        case "idkit/auth-error": {
          const translated = t(
            msg.messageKey,
            msg.messageParams as Record<string, string | number> | undefined,
          );
          setStatusText(translated);
          readBanned();
          setIframeVisible(false);
          return;
        }
        case "idkit/auth-cancelled": {
          setStatusText("");
          setIframeVisible(false);
          setTrialReturned(wentWithCard.current);
          return;
        }
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [readBanned, redirectToNext, t]);

  // Let the user dismiss the iframe with Esc. Backdrop click is
  // handled inline on the overlay element below.
  useEffect(() => {
    if (!iframeVisible) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeIframe();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [iframeVisible, closeIframe]);

  const iframeSrc = useMemo(() => {
    // `next` is propagated as a query param so that if we ever let
    // the iframe handle its own post-success navigation, it already
    // has the target. Today the parent is what navigates, but
    // passing it along keeps the two routes interchangeable for
    // direct debugging access to /login/idkit.
    const reauth = typeof window !== "undefined" && isReauth(window.location.search) ? "&reauth=1" : "";
    return `/login/idkit?next=${encodeURIComponent(nextPath)}${reauth}`;
  }, [nextPath]);

  const handleOpenWidget = (withCard = false) => {
    wentWithCard.current = withCard;
    if (withCard) keepTrialCard(trial);
    else if (!reauth) clearTrialCard();
    if (signedInRef.current) {
      window.location.assign(nextPath);
      return;
    }
    setStatusText(t("auth.statusVerifying"));

    // Mobile UA detection. On phones IDKit's "Open World App" button
    // fires either an Android App Link (`https://world.org/...`) or an
    // iOS universal link, both of which Chrome/Safari intercept BEFORE
    // making the network request to open World App directly. From
    // *inside an iframe* that intent-handoff is unreliable on Android
    // Chrome — the browser tends to navigate the iframe to world.org
    // instead of opening the app, so the user never sees World App
    // launch. Top-level navigation works around this without sandboxing
    // tricks. Desktop keeps the iframe so the eval-isolation boundary
    // (docs/18 §10.3) stays intact.
    if (typeof navigator !== "undefined") {
      const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(
        navigator.userAgent,
      );
      if (isMobile) {
        // Keep a pairing link's part after `#` across the World ID page.
        window.location.assign(
          iframeSrc + withPairingHash(nextPath, window.location.hash).slice(nextPath.length),
        );
        return;
      }
    }

    setIframeVisible(true);
  };

  // Pressed again while it is open: back to its top.
  const [makerOpened, setMakerOpened] = useState(0);
  const openMaker = () => {
    setMaking(true);
    setMakerOpened((n) => n + 1);
  };

  const statusKind: "idle" | "ok" | "error" = statusText === t("auth.statusSuccess")
    ? "ok"
    : statusText.includes("failed") || statusText.includes("error") || statusText.includes("Failed") || statusText.includes("Error") || statusText.includes("失敗")
      ? "error"
      : "idle";

  const status = (
    <p className="lgx-status" data-kind={statusKind} data-testid="login-status" role="status" aria-live="polite">
      {statusText || "\u00A0"}
    </p>
  );
  // One main button at a time: the card, once there is a reason to make it.
  const cardLeads = making || decided;

  return (
    <main
      className="ai-login-root ai-concept-page lgx-page"
      data-testid="login-root"
      style={{ background: "#0a0c18", color: "#e8ecff" }}
    >
      {/* The concept page's backdrop: grid floor, stars, corner marks. */}
      <div className="ai-login-grid" aria-hidden="true" />
      <div className="ai-login-stars" aria-hidden="true" />
      <button
        type="button"
        className="ai-concept-lang-toggle"
        onClick={toggleLocale}
        aria-label={locale === "en" ? "日本語に切り替え" : "Switch to English"}
        data-testid="login-lang-toggle"
      >
        {locale === "en" ? "JP" : "EN"}
      </button>
      <div className="ai-login-hud" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      {/* For someone who has an account: no scrolling to find it. */}
      {reauth ? null : (
        <button type="button" className="lgx-login" onClick={() => handleOpenWidget()} disabled={iframeVisible} data-testid="login-top">
          {t("concept.login")}
        </button>
      )}

      {iframeVisible ? (
        <div
          className="ai-login-iframe-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={t("auth.connectWorldId")}
          data-testid="login-iframe-overlay"
          onClick={(event) => {
            // Backdrop-click cancel: only trigger when the click
            // lands on the overlay itself, not on the iframe child.
            if (event.target === event.currentTarget) {
              closeIframe();
            }
          }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 1000,
            // Semi-transparent dim so the background isn't fully
            // hidden — reassures the user that they're still on
            // NexusInbox while IDKit does its thing.
            background: "rgba(4, 6, 14, 0.72)",
            backdropFilter: "blur(4px)",
          }}
        >
          <iframe
            ref={iframeRef}
            src={iframeSrc}
            name="idkit"
            title={t("auth.connectWorldId")}
            data-testid="login-iframe"
            // No sandbox attribute: IDKit needs clipboard, popups
            // (World App deeplink), and network access to the
            // WalletConnect bridge. Security is enforced via the
            // iframe's own CSP (`frame-ancestors 'self'` + strict
            // nonce) and the same-origin boundary.
            style={{
              position: "fixed",
              inset: 0,
              width: "100vw",
              height: "100vh",
              border: 0,
              background: "transparent",
            }}
          />
        </div>
      ) : null}

      {banned ? <BannedDialog onClose={() => setBanned(false)} /> : null}

      {reauth ? (
        <section className="lgx-recheck" aria-labelledby="recheck-title" data-testid="login-recheck">
          <p className="lgx-recheck-brand">NexusInbox</p>
          <h1 id="recheck-title">{t("reauth.pageTitle")}</h1>
          <p>
            {t("reauth.pageWhy")}
            {stillSignedIn ? t("reauth.pageSignedIn") : null}
          </p>
          <p>{t("reauth.pageReturn")}</p>
          <button className="ai-login-cta" type="button" onClick={() => handleOpenWidget()} disabled={iframeVisible} data-testid="login-cta">
            <span>{iframeVisible ? t("auth.verifying") : t("reauth.button")}</span>
          </button>
          {stillSignedIn ? (
            <a className="lgx-howto" href={uncheckedPath(nextPath)}>
              {t("reauth.pageBack")}
            </a>
          ) : null}
          {status}
        </section>
      ) : (
        <div className="ai-concept-scroll">
          <section className="ai-concept-hero" aria-labelledby="lg-title">
            <div className="ai-login-brand">
              <span className="dot" />
              <span>{t("auth.kicker")}</span>
            </div>
            <h1 id="lg-title" className="ai-login-title">
              <span className="glitch" data-text={t("concept.heroTitle1")}>
                {t("concept.heroTitle1")}
              </span>
              <br />
              <span className="glitch" data-text={t("concept.heroTitle2")}>
                {t("concept.heroTitle2")}
              </span>
            </h1>
            <p className="ai-concept-hero-slogan lgx-slogan">{t("auth.hero")}</p>
            <p className="ai-concept-hero-sub">{t("auth.sub")}</p>
            <div className="lgx-hero-card">
              <button type="button" onClick={openMaker} data-testid="hero-make-card">
                {t("trial.heroMake")}
                <small>{t("trial.openHint")}</small>
              </button>
              <a href="#demo">{t("trial.heroDemo")} <span aria-hidden="true">↓</span></a>
              <p>{t("concept.condition")}</p>
            </div>
          </section>

          <div id="demo" className="lgx-demo">
            <ConversationDemo onMakeCard={openMaker} onDecided={setDecided} />
          </div>
          {making ? (
            <TrialCardMaker
              key={makerOpened}
              card={trial}
              returned={trialReturned}
              disabled={iframeVisible}
              onChange={(card) => {
                setTrial(card);
                updateTrialCard(card);
                setTrialReturned(false);
              }}
              onStart={() => handleOpenWidget(true)}
            >
              {status}
            </TrialCardMaker>
          ) : decided ? null : (
            <TrialCardInvite onOpen={openMaker} />
          )}

          <section className="ai-concept-cta-section lgx-cta">
            {/* Why World ID, before the button (docs/41 §4.1); the card says it itself. */}
            {making ? null : (
              <p className="lgx-note" style={{ margin: "0 0 14px" }}>
                {t("auth.ctaNote")}
              </p>
            )}
            {cardLeads ? (
              <button key="quiet" type="button" className="lgx-start-quiet" onClick={() => handleOpenWidget()} disabled={iframeVisible} data-testid="login-cta">
                {t("trial.without")}
              </button>
            ) : (
              <button
                key="main"
                className="ai-login-cta ai-concept-cta-link"
                type="button"
                onClick={() => handleOpenWidget()}
                disabled={iframeVisible}
                data-testid="login-cta"
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20" />
                  <path d="M2 12h20" />
                </svg>
                <span>{iframeVisible ? t("auth.verifying") : t("auth.start")}</span>
              </button>
            )}
            <p className="lgx-note">
              <Link href="/help" className="lgx-howto">
                {t("auth.howTo")}
              </Link>
            </p>
            {making ? null : status}
          </section>

          <ul className="lgx-points">
            <li>
              <span className="marker" />
              <b>{t("auth.pointPrivateTitle")}</b>
              <span>{t("auth.pointPrivateDesc")}</span>
            </li>
            <li>
              <span className="marker" style={{ background: "#7dffb0", boxShadow: "0 0 8px #7dffb0" }} />
              <b>{t("auth.pointHumanTitle")}</b>
              <span>{t("auth.pointHumanDesc")}</span>
            </li>
            <li>
              <span className="marker" style={{ background: "#ff9ee0", boxShadow: "0 0 8px #ff9ee0" }} />
              <b>{t("auth.pointAiTitle")}</b>
              <span>{t("auth.pointAiDesc")}</span>
            </li>
          </ul>

          <footer className="ai-concept-footer">
            <nav className="ai-concept-footer-links" aria-label={t("auth.linksLabel")}>
              <Link href="/concept" className="ai-concept-footer-link">
                {t("auth.conceptLink")}
              </Link>
              <span className="ai-concept-footer-sep">|</span>
              <Link href="/help" className="ai-concept-footer-link">
                {t("legal.helpLink")}
              </Link>
              <span className="ai-concept-footer-sep">|</span>
              <Link href="/terms" className="ai-concept-footer-link">
                {t("legal.termsLink")}
              </Link>
              <span className="ai-concept-footer-sep">|</span>
              <Link href="/privacy" className="ai-concept-footer-link">
                {t("legal.privacyLink")}
              </Link>
            </nav>
          </footer>
        </div>
      )}
    </main>
  );
}
