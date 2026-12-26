"use client";

// What a person can do about unwanted messages (docs/53, mock
// docs/help_dialog_mock.html): stop them, keep them, and ask for help. The
// operator cannot read messages, so nothing here is sent to them.

import { useEffect, useRef, useState } from "react";
import { useBlockFromMessageMutation } from "../../../lib/api/hooks";
import { useTranslation } from "../../../lib/i18n";

const LINES = [
  { key: "emergency", number: "110", href: "tel:110" },
  { key: "police", number: "#9110", href: "tel:%239110" },
  { key: "consumer", number: "188", href: "tel:188" },
];

export function TroubleDialog({
  messageId,
  onSave,
  onClose,
}: {
  /** A message from the person, to block them by. */
  messageId: string;
  /** Null when this browser can open none of the messages. */
  onSave: (() => void) | null;
  onClose: () => void;
}) {
  const { t, locale } = useTranslation();
  const block = useBlockFromMessageMutation();
  const [saved, setSaved] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    heading.current?.focus();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="ic-dialog rp-dialog"
      aria-labelledby="trouble-title"
      data-testid="trouble-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="trouble-title" ref={heading} tabIndex={-1}>
        {t("trouble.title")}
      </h2>
      <p>{t("trouble.lead")}</p>
      <section className="tr-step">
        <h3>{t("trouble.stop.title")}</h3>
        {block.isSuccess ? (
          <div role="status">
            <p className="tr-ok">✓ {t("trouble.stop.done")}</p>
            <p>{t("trouble.stop.doneBody")}</p>
          </div>
        ) : (
          <>
            <p>{t("trouble.stop.body")}</p>
            {block.isError ? (
              <p className="sh-note error" role="alert">
                {t("trouble.stop.failed")}
              </p>
            ) : null}
            <button
              type="button"
              className="dm-btn accent"
              disabled={block.isPending}
              onClick={() => block.mutate({ messageId, payload: { level: "l2_identity" } })}
            >
              {t("trouble.stop.button")}
            </button>
          </>
        )}
      </section>
      <section className="tr-step">
        <h3>{t("trouble.keep.title")}</h3>
        {onSave ? (
          <>
            <p>{t("trouble.keep.body")}</p>
            <button
              type="button"
              className="dm-btn"
              onClick={() => {
                onSave();
                setSaved(true);
              }}
            >
              {t("messages.save")}
            </button>
            {saved ? (
              <p className="tr-ok" role="status">
                ✓ {t("trouble.keep.done")}
              </p>
            ) : null}
            <p className="tr-note">{t("trouble.keep.note")}</p>
          </>
        ) : (
          <p>{t("trouble.keep.locked")}</p>
        )}
      </section>
      <section className="tr-step">
        <h3>{t("trouble.ask.title")}</h3>
        {/* The numbers are for Japan only. */}
        {locale === "ja" ? null : <p>{t("trouble.ask.abroad")}</p>}
        <ul className="tr-lines">
          {LINES.map(({ key, number, href }) => (
            <li key={key}>
              <a href={href}>{number}</a>
              <span>{t(`trouble.ask.${key}`)}</span>
            </li>
          ))}
        </ul>
      </section>
      <div className="dm-btns rp-end">
        <button type="button" className={block.isSuccess ? "dm-btn accent" : "dm-btn"} onClick={onClose}>
          {t("trouble.close")}
        </button>
      </div>
    </dialog>
  );
}
