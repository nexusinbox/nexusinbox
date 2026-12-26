"use client";

// What a warned, stopped or banned person is told (docs/51 §4, mock
// docs/account_stop_mock.html): a line above every page, and the details on
// request. Never who reported it.

import { useEffect, useRef, useState } from "react";
import { useRestriction, useStopped } from "../../lib/account/restriction";
import { useAcknowledgeWarningMutation } from "../../lib/api/hooks";
import type { AccountRestriction } from "../../lib/api/types";
import { formatDay, formatMoment } from "../../lib/format/moment";
import { useTranslation } from "../../lib/i18n";
import { CONTACT_FORM_URL } from "../../lib/legal/contact";

export function RestrictionNotice() {
  const { t, locale } = useTranslation();
  const restriction = useRestriction();
  const [open, setOpen] = useState(false);
  if (!restriction) return null;
  const { level } = restriction;
  const until = restriction.until ? formatMoment(restriction.until, { locale }) : "";
  return (
    <>
      <div className="rs-bar" data-level={level} role="status" data-testid="restriction-notice">
        <div>
          <strong>{t(`restriction.${level}.title`, { until })}</strong>
          <span>{t(`restriction.${level}.line`, { reason: t(`restriction.reason.${restriction.reason}`) })}</span>
        </div>
        <button type="button" className="dm-btn" onClick={() => setOpen(true)}>
          {t("restriction.more")}
        </button>
      </div>
      {open ? <RestrictionDialog restriction={restriction} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function RestrictionDialog({ restriction, onClose }: { restriction: AccountRestriction; onClose: () => void }) {
  const { t, locale } = useTranslation();
  const acknowledge = useAcknowledgeWarningMutation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const { level } = restriction;
  const items = (key: string) => t(`restriction.${level}.${key}`).split("\n");
  return (
    <dialog
      ref={dialog}
      className="ic-dialog"
      aria-labelledby="restriction-title"
      data-testid="restriction-details"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="restriction-title">{t(`restriction.${level}.heading`)}</h2>
      <p>{t(`restriction.${level}.body`)}</p>
      <dl className="rs-facts">
        <dt>{t("restriction.reasonLabel")}</dt>
        <dd>{t(`restriction.reason.${restriction.reason}`)}</dd>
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
      <p className="rs-ask">{t("restriction.ask")}</p>
      {acknowledge.isError ? (
        <p className="sh-note error" role="alert">
          {t("restriction.closeFailed")}
        </p>
      ) : null}
      <div className="dm-btns">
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
          <button type="button" className="dm-btn accent" onClick={onClose}>
            {t("restriction.close")}
          </button>
        )}
        <a className="dm-btn" href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer">
          {t("nav.feedback")} ↗
        </a>
      </div>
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
