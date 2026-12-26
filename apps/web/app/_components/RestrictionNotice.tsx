"use client";

// What a warned, stopped or banned person is told (docs/51 §4, mock
// docs/account_stop_mock.html): a line above every page, and the details on
// request, where a stopped person can ask once for a review (§8, mock
// docs/card_report_mock.html). Never who reported it.

import { useEffect, useRef, useState } from "react";
import { reasonText, useRestriction, useStopped } from "../../lib/account/restriction";
import { ApiError } from "../../lib/api/client";
import { useAcknowledgeWarningMutation, useAppealMutation } from "../../lib/api/hooks";
import type { AccountRestriction } from "../../lib/api/types";
import { formatDay, formatMoment } from "../../lib/format/moment";
import { useTranslation } from "../../lib/i18n";
import { CONTACT_FORM_URL } from "../../lib/legal/contact";
import { MAX_APPEAL, REPORT_PUBLIC_KEY } from "../../lib/reports/send-report";

export function RestrictionNotice() {
  const { t, locale } = useTranslation();
  const restriction = useRestriction();
  const [open, setOpen] = useState(false);
  if (!restriction) return null;
  const { level } = restriction;
  const until = restriction.until ? formatMoment(restriction.until, { locale }) : "";
  if (level === "lifted") return <LiftedNotice id={restriction.id} />;
  const card = level === "warn" && restriction.card !== undefined;
  const line = restriction.appeal
    ? t(restriction.appeal.open ? "restriction.appeal.waitLine" : "restriction.appeal.keptLine")
    : card
      ? t("restriction.card.line")
      : t(`restriction.${level}.line`, { reason: reasonText(t, restriction.reason) });
  return (
    <>
      <div className="rs-bar" data-level={level} role="status" data-testid="restriction-notice">
        <div>
          <strong>{card ? t("restriction.card.title") : t(`restriction.${level}.title`, { until })}</strong>
          <span>{line}</span>
        </div>
        <button type="button" className="dm-btn" onClick={() => setOpen(true)}>
          {t("restriction.more")}
        </button>
      </div>
      {open ? <RestrictionDialog restriction={restriction} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A stop that ended on the person's appeal, until they close this. */
function LiftedNotice({ id }: { id: string }) {
  const { t } = useTranslation();
  const acknowledge = useAcknowledgeWarningMutation();
  return (
    <div className="rs-bar" data-level="lifted" role="status" data-testid="restriction-notice">
      <div>
        <strong>{t("restriction.lifted.title")}</strong>
        <span>{t(acknowledge.isError ? "restriction.closeFailed" : "restriction.lifted.line")}</span>
      </div>
      <button type="button" className="dm-btn" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(id)}>
        {t("restriction.understood")}
      </button>
    </div>
  );
}

function RestrictionDialog({ restriction, onClose }: { restriction: AccountRestriction; onClose: () => void }) {
  const { t, locale } = useTranslation();
  const acknowledge = useAcknowledgeWarningMutation();
  const appeal = useAppealMutation();
  const [step, setStep] = useState<"details" | "write" | "sent">("details");
  const [text, setText] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  // Each step is read from its heading.
  useEffect(() => {
    heading.current?.focus();
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [step]);
  const { level } = restriction;
  const card = level === "warn" && restriction.card !== undefined;
  // Without the operator's key there is nobody to open what is written.
  const canAppeal = level !== "warn" && !restriction.appeal && !!REPORT_PUBLIC_KEY;
  const items = (key: string) => t(`restriction.${level}.${key}`).split("\n");
  return (
    <dialog
      ref={dialog}
      className="ic-dialog rp-dialog"
      aria-labelledby="restriction-title"
      data-testid="restriction-details"
      onCancel={(event) => {
        event.preventDefault();
        if (!appeal.isPending) onClose();
      }}
    >
      {step === "write" ? (
        <>
          <h2 id="restriction-title" ref={heading} tabIndex={-1}>
            {t("restriction.appeal.title")}
          </h2>
          <p>{t("restriction.appeal.lead")}</p>
          <label className="rp-note">
            <span>{t("restriction.appeal.label", { max: MAX_APPEAL })}</span>
            <textarea
              value={text}
              maxLength={MAX_APPEAL}
              rows={6}
              aria-describedby="appeal-example"
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <p className="rp-count">
            {text.length} / {MAX_APPEAL}
          </p>
          <p className="rp-hint" id="appeal-example">
            {t("restriction.appeal.example")}
          </p>
          <div className="rp-box">{t("restriction.appeal.who")}</div>
          {appeal.isError ? (
            <p className="sh-note error" role="alert">
              {t(
                appeal.error instanceof ApiError && [404, 409].includes(appeal.error.status)
                  ? "restriction.appeal.ended"
                  : "restriction.appeal.failed",
              )}
            </p>
          ) : null}
          <div className="dm-btns rp-end">
            <button
              type="button"
              className="dm-btn accent"
              disabled={!text.trim() || appeal.isPending}
              onClick={() => appeal.mutate({ id: restriction.id, text }, { onSuccess: () => setStep("sent") })}
            >
              {t(appeal.isPending ? "restriction.appeal.sending" : "restriction.appeal.send")}
            </button>
            <button type="button" className="dm-btn" disabled={appeal.isPending} onClick={() => setStep("details")}>
              {t("restriction.appeal.back")}
            </button>
          </div>
        </>
      ) : step === "sent" ? (
        <>
          <h2 id="restriction-title" ref={heading} tabIndex={-1}>
            {t("restriction.appeal.doneTitle")}
          </h2>
          <p>{t("restriction.appeal.doneBody")}</p>
          <p>{t("restriction.appeal.doneWait")}</p>
          <div className="dm-btns rp-end">
            <button type="button" className="dm-btn accent" onClick={onClose}>
              {t("restriction.close")}
            </button>
          </div>
        </>
      ) : (
        <>
          <h2 id="restriction-title" ref={heading} tabIndex={-1}>
            {card ? t("restriction.card.title") : t(`restriction.${level}.heading`)}
          </h2>
          <p>{card ? t("restriction.card.body") : t(`restriction.${level}.body`)}</p>
          <dl className="rs-facts">
            {card && restriction.card ? (
              <>
                <dt>{t("restriction.card.agent")}</dt>
                <dd dir="auto">{restriction.card}</dd>
              </>
            ) : null}
            <dt>{t("restriction.reasonLabel")}</dt>
            <dd>{reasonText(t, restriction.reason)}</dd>
            <dt>{t(`restriction.${level}.dateLabel`)}</dt>
            <dd>
              {restriction.until
                ? t("restriction.untilValue", { until: formatMoment(restriction.until, { locale }) })
                : formatDay(restriction.created_at, { locale })}
            </dd>
          </dl>
          {level === "warn" ? null : (
            <div className="rs-lists">
              <h3>{t("restriction.cannot")}</h3>
              <ul>
                {items("cannot").map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <h3>{t("restriction.can")}</h3>
              <ul>
                {items("can").map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          {!card && restriction.card !== undefined ? (
            <p>
              {restriction.card
                ? t("restriction.card.also", { agent: restriction.card })
                : t("restriction.card.alsoGone")}
            </p>
          ) : null}
          {card ? <p>{t("restriction.card.next")}</p> : null}
          {restriction.appeal ? (
            <div className="rp-box" data-testid="appeal-state">
              <h3>{t(restriction.appeal.open ? "restriction.appeal.waitTitle" : "restriction.appeal.keptTitle")}</h3>
              <p>
                {t(restriction.appeal.open ? "restriction.appeal.waitBody" : "restriction.appeal.keptBody", {
                  day: formatDay(restriction.appeal.at, { locale }),
                })}
              </p>
            </div>
          ) : (
            <p className="rs-ask">
              {t(card ? "restriction.card.ask" : canAppeal ? "restriction.askReview" : "restriction.ask")}
            </p>
          )}
          {acknowledge.isError ? (
            <p className="sh-note error" role="alert">
              {t("restriction.closeFailed")}
            </p>
          ) : null}
          <div className="dm-btns rp-end">
            {canAppeal ? (
              <button type="button" className="dm-btn accent" onClick={() => setStep("write")}>
                {t("restriction.appeal.open")}
              </button>
            ) : null}
            {level === "warn" ? (
              <button
                type="button"
                className="dm-btn accent"
                disabled={acknowledge.isPending}
                onClick={() => acknowledge.mutate(restriction.id, { onSuccess: onClose })}
              >
                {t("restriction.understood")}
              </button>
            ) : (
              <button type="button" className={canAppeal ? "dm-btn" : "dm-btn accent"} onClick={onClose}>
                {t("restriction.close")}
              </button>
            )}
            {canAppeal || restriction.appeal ? null : (
              <a className="dm-btn" href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer">
                {t("nav.feedback")} ↗
              </a>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}

/** Stands where a message would be written. */
export function StoppedNote() {
  const { t, locale } = useTranslation();
  const stopped = useStopped();
  if (!stopped) return null;
  return (
    <p data-testid="stopped-note">
      {stopped.until
        ? t("restriction.suspend.composer", { until: formatMoment(stopped.until, { locale }) })
        : t("restriction.ban.composer")}
    </p>
  );
}
