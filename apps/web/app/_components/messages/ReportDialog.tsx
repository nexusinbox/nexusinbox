"use client";

// Reporting messages from one conversation to the operator (docs/51 §3,
// mock docs/report_mock.html): choose, see exactly what is handed over, send.

import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../../lib/api/client";
import { useBlockFromMessageMutation, useReportStatusQuery, useSendReportMutation } from "../../../lib/api/hooks";
import { formatMoment } from "../../../lib/format/moment";
import { useTranslation } from "../../../lib/i18n";
import type { ViewerKey } from "../../../lib/inbox/decrypt-message";
import { CONTACT_FORM_URL } from "../../../lib/legal/contact";
import {
  MAX_REPORT_MESSAGES,
  MAX_REPORT_NOTE,
  REPORT_REASONS,
  type ReportReason,
} from "../../../lib/reports/send-report";

/** A received message as the dialog lists it, oldest first. */
export type ReportItem = {
  id: string;
  at: string;
  subject: string;
  text: string;
  /** It carries a request, whose details go along with the text. */
  request: boolean;
  /** Set when this browser opened it and the sender's signature held. */
  key: ViewerKey | null;
  /** Why it cannot be chosen. */
  problem: "loading" | "locked" | "unproven" | null;
};

type Step = "choose" | "confirm" | "done";

export function ReportDialog({
  items,
  onClose,
  onBlock,
}: {
  items: ReportItem[];
  onClose: () => void;
  /** Opens the block panel instead, when nothing can be reported. */
  onBlock: () => void;
}) {
  const { t, locale } = useTranslation();
  const status = useReportStatusQuery();
  const send = useSendReportMutation();
  const block = useBlockFromMessageMutation();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step>("choose");
  // Null until the person touches the list: then the newest one is chosen.
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [blocked, setBlocked] = useState<"yes" | "no" | "failed">("no");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const reported = new Set(status.data?.reported_message_ids ?? []);
  const open = items.filter((m) => m.key && !m.problem && !reported.has(m.id));
  const newest = open.at(-1)?.id;
  const selected = open.filter((m) => (chosen ? chosen.includes(m.id) : m.id === newest));
  const limit =
    status.data?.remaining === 0 || (send.error instanceof ApiError && send.error.status === 429);
  const screen: Step | "limit" | "loading" | "failed" | "locked" | "none" =
    step === "done"
      ? "done"
      : limit
        ? "limit"
        : status.isError
          ? "failed"
          : status.isPending || (open.length === 0 && items.some((m) => m.problem === "loading"))
            ? "loading"
            : open.length === 0
              ? items.some((m) => m.problem === "locked")
                ? "locked"
                : "none"
              : step;

  // Each screen is read from its heading, and the list from its newest end.
  useEffect(() => {
    heading.current?.focus();
    if (dialog.current) dialog.current.scrollTop = 0;
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [screen]);

  const toggle = (id: string, on: boolean) => {
    const ids = selected.map((m) => m.id);
    setChosen(on ? [...ids, id] : ids.filter((other) => other !== id));
  };

  const submit = async () => {
    if (!reason) return;
    try {
      await send.mutateAsync({
        reason,
        note,
        messages: selected.flatMap((m) => (m.key ? [{ id: m.id, key: m.key }] : [])),
      });
    } catch {
      return; // Shown from send.error.
    }
    if (alsoBlock) {
      const done = await block
        .mutateAsync({ messageId: selected[0].id, payload: { level: "l2_identity" } })
        .then(() => true)
        .catch(() => false);
      setBlocked(done ? "yes" : "failed");
    }
    setStep("done");
  };
  const busy = send.isPending || block.isPending;
  const problemText = (m: ReportItem) =>
    reported.has(m.id) ? t("report.alreadyReported") : m.problem ? t(`report.problem.${m.problem}`) : null;

  const title = (text: string, count?: string) => (
    <>
      {count ? <p className="rp-step">{count}</p> : null}
      <h2 id="report-title" ref={heading} tabIndex={-1}>
        {text}
      </h2>
    </>
  );
  const contact = (
    <a className="dm-btn" href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer">
      {t("nav.feedback")} ↗
    </a>
  );
  const close = (
    <button type="button" className="dm-btn" onClick={onClose}>
      {t("report.close")}
    </button>
  );

  return (
    <dialog
      ref={dialog}
      className="ic-dialog rp-dialog"
      aria-labelledby="report-title"
      data-testid="report-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      {screen === "choose" ? (
        <>
          {title(t("report.title"), "1 / 2")}
          <p>{t("report.lead")}</p>
          <fieldset>
            <legend>{t("report.which", { max: MAX_REPORT_MESSAGES })}</legend>
            <div className="rp-list" ref={list}>
              {items.map((m) => {
                const checked = selected.some((s) => s.id === m.id);
                const problem = problemText(m);
                return (
                  <label key={m.id} className="rp-pick">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!!problem || (!checked && selected.length >= MAX_REPORT_MESSAGES)}
                      onChange={(event) => toggle(m.id, event.target.checked)}
                    />
                    <span>
                      <span className="rp-text">{m.text || m.subject || t("report.noText")}</span>
                      <small>{formatMoment(m.at, { locale })}</small>
                      {problem ? <small className="rp-no">{problem}</small> : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <fieldset>
            <legend>{t("restriction.reasonLabel")}</legend>
            <div className="rp-why">
              {REPORT_REASONS.map((r) => (
                <label key={r} className="rp-pick">
                  <input type="radio" name="report-reason" checked={reason === r} onChange={() => setReason(r)} />
                  <span>{t(`restriction.reason.${r}`)}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="rp-note">
            <span>{t("report.note", { max: MAX_REPORT_NOTE })}</span>
            <textarea value={note} maxLength={MAX_REPORT_NOTE} rows={3} onChange={(event) => setNote(event.target.value)} />
          </label>
          <div className="dm-btns rp-end">
            <button
              type="button"
              className="dm-btn accent"
              disabled={!reason || selected.length === 0}
              onClick={() => setStep("confirm")}
            >
              {t("report.next")}
            </button>
            <button type="button" className="dm-btn" onClick={onClose}>
              {t("report.cancel")}
            </button>
          </div>
        </>
      ) : screen === "confirm" && reason ? (
        <>
          {title(t("report.confirmTitle"), "2 / 2")}
          <section className="rp-box">
            <h3>{t("report.handsOver")}</h3>
            {selected.map((m) => (
              <blockquote key={m.id}>
                {m.subject ? <strong>{m.subject}</strong> : null}
                <span className="rp-full">{m.text}</span>
                {m.request ? <small>{t("report.withRequest")}</small> : null}
                <small>{formatMoment(m.at, { locale })}</small>
              </blockquote>
            ))}
            <p>{t("report.reasonLine", { reason: t(`restriction.reason.${reason}`) })}</p>
            {note.trim() ? <p className="rp-full">{t("report.noteLine", { note: note.trim() })}</p> : null}
            <p className="rp-sub">{t("report.proof")}</p>
          </section>
          <section className="rp-box">
            <h3>{t("report.keeps")}</h3>
            <ul>
              <li>{t("report.keepsOthers")}</li>
              <li>{t("report.keepsFiles")}</li>
            </ul>
          </section>
          <label className="rp-pick">
            <input type="checkbox" checked={alsoBlock} onChange={(event) => setAlsoBlock(event.target.checked)} />
            <span>
              {t("report.block")}
              <small>{t("report.blockNote")}</small>
            </span>
          </label>
          <p className="rp-sub">{t("report.notTold")}</p>
          {send.isError ? (
            <p className="sh-note error" role="alert">
              {t(send.error instanceof ApiError && send.error.status === 409 ? "report.duplicate" : "report.failed")}
            </p>
          ) : null}
          <div className="dm-btns rp-end">
            <button type="button" className="dm-btn accent" disabled={busy} onClick={() => void submit()}>
              {t(busy ? "report.sending" : "report.send")}
            </button>
            <button
              type="button"
              className="dm-btn"
              disabled={busy}
              onClick={() => {
                send.reset();
                setStep("choose");
              }}
            >
              {t("report.back")}
            </button>
          </div>
        </>
      ) : screen === "done" ? (
        <>
          {title(t("report.doneTitle"))}
          <p>{t(`report.blocked.${blocked}`)}</p>
          <p>{t("report.doneNext")}</p>
          <p className="rp-sub">{t("report.doneSafety")}</p>
          <div className="dm-btns rp-end">
            <button type="button" className="dm-btn accent" onClick={onClose}>
              {t("report.close")}
            </button>
          </div>
        </>
      ) : screen === "loading" || screen === "failed" ? (
        <>
          {title(t("report.title"))}
          <p role="status">{t(screen === "loading" ? "report.loading" : "report.statusFailed")}</p>
          <div className="dm-btns rp-end">{close}</div>
        </>
      ) : (
        <>
          {title(t(`report.${screen}Title`))}
          <p>{t(`report.${screen}Body`)}</p>
          <div className="dm-btns rp-end">
            <button type="button" className="dm-btn accent" onClick={onBlock}>
              {t("report.blockInstead")}
            </button>
            {contact}
            {close}
          </div>
        </>
      )}
    </dialog>
  );
}
