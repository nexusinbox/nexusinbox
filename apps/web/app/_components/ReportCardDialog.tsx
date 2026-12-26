"use client";

// Reporting a public card to the operator (docs/51 §3.1, mock
// docs/card_report_mock.html). The card is what the server has when the
// report comes in; only the note is written, and sealed, here.

import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../lib/api/client";
import { useAgentsQuery, useReportCardMutation, useReportStatusQuery } from "../../lib/api/hooks";
import { useTranslation } from "../../lib/i18n";
import { CONTACT_FORM_URL } from "../../lib/legal/contact";
import { MAX_REPORT_NOTE, REPORT_PUBLIC_KEY, REPORT_REASONS, type ReportReason } from "../../lib/reports/send-report";

/** The link under a card, and what it opens. */
export function ReportCard({ aid, signedIn }: { aid: string; signedIn: boolean }) {
  if (!REPORT_PUBLIC_KEY) return null;
  return signedIn ? <SignedIn aid={aid} /> : <Entry aid={aid} signedIn={false} />;
}

/** Nobody reports their own card. */
function SignedIn({ aid }: { aid: string }) {
  const agents = useAgentsQuery();
  if (agents.isPending || agents.data?.agents.some((a) => a.aid === aid)) return null;
  return <Entry aid={aid} signedIn />;
}

function Entry({ aid, signedIn }: { aid: string; signedIn: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // Back from signing in to report.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("report")) return;
    url.searchParams.delete("report");
    window.history.replaceState(window.history.state, "", url);
    if (signedIn) setOpen(true);
  }, [signedIn]);
  return (
    <>
      <button type="button" className="rp-link" data-testid="report-card" onClick={() => setOpen(true)}>
        {t("report.card.link")}
      </button>
      {open ? <ReportCardDialog aid={aid} signedIn={signedIn} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ReportCardDialog({ aid, signedIn, onClose }: { aid: string; signedIn: boolean; onClose: () => void }) {
  const send = useReportCardMutation();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="ic-dialog rp-dialog"
      aria-labelledby="report-card-title"
      data-testid="report-card-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!send.isPending) onClose();
      }}
    >
      {signedIn ? <Form aid={aid} send={send} onClose={onClose} /> : <SignIn aid={aid} onClose={onClose} />}
    </dialog>
  );
}

/** Each screen is read from its heading. */
function Title({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h2 id="report-card-title" ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}

function Contact() {
  const { t } = useTranslation();
  return (
    <a className="dm-btn" href={CONTACT_FORM_URL} target="_blank" rel="noopener noreferrer">
      {t("nav.feedback")} ↗
    </a>
  );
}

function SignIn({ aid, onClose }: { aid: string; onClose: () => void }) {
  const { t } = useTranslation();
  const back = `/to/${encodeURIComponent(aid)}?report=1`;
  return (
    <>
      <Title>{t("report.card.loginTitle")}</Title>
      <p>{t("report.card.loginBody")}</p>
      <p className="rp-sub">{t("report.card.loginOther")}</p>
      <div className="dm-btns rp-end">
        <a className="dm-btn accent" href={`/login?next=${encodeURIComponent(back)}`}>
          {t("report.card.login")}
        </a>
        <Contact />
        <button type="button" className="dm-btn" onClick={onClose}>
          {t("report.cancel")}
        </button>
      </div>
    </>
  );
}

function Form({
  aid,
  send,
  onClose,
}: {
  aid: string;
  send: ReturnType<typeof useReportCardMutation>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const status = useReportStatusQuery();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [block, setBlock] = useState(true);
  const refused = send.error instanceof ApiError ? send.error.status : null;
  const signedOut = refused === 401 || (status.error instanceof ApiError && status.error.status === 401);

  const say = (title: string, lines: string[], contact = false) => (
    <>
      <Title key={title}>{title}</Title>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="dm-btns rp-end">
        <button type="button" className="dm-btn accent" onClick={onClose}>
          {t("report.close")}
        </button>
        {contact ? <Contact /> : null}
      </div>
    </>
  );

  if (send.isSuccess) {
    return (
      <>
        <Title key="done">{t("report.doneTitle")}</Title>
        <p>{t(block ? "report.blocked.yes" : "report.blocked.no")}</p>
        <p>{t("report.doneNext")}</p>
        <p className="rp-sub">{t("report.doneSafety")}</p>
        <div className="dm-btns rp-end">
          <button type="button" className="dm-btn accent" onClick={onClose}>
            {t("report.close")}
          </button>
        </div>
      </>
    );
  }
  if (signedOut) return <SignIn key="login" aid={aid} onClose={onClose} />;
  if (status.isPending) return say(t("report.card.title"), [t("report.loading")]);
  if (status.isError) return say(t("report.card.title"), [t("report.statusFailed")]);
  if (refused === 409 || status.data.reported_card_aids?.includes(aid)) {
    return say(t("report.card.againTitle"), [t("report.card.againBody")]);
  }
  if (refused === 429 || status.data.remaining === 0) return say(t("report.limitTitle"), [t("report.limitBody")], true);
  if (refused === 404) return say(t("report.card.goneTitle"), [t("report.card.goneBody")], true);
  return (
    <>
      <Title key="form">{t("report.card.title")}</Title>
      <p>{t("report.card.lead")}</p>
      <fieldset>
        <legend>{t("restriction.reasonLabel")}</legend>
        <div className="rp-why">
          {REPORT_REASONS.map((r) => (
            <label key={r} className="rp-pick">
              <input type="radio" name="card-reason" checked={reason === r} onChange={() => setReason(r)} />
              <span>{t(`restriction.reason.${r}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="rp-note">
        <span>{t("report.note", { max: MAX_REPORT_NOTE })}</span>
        <textarea value={note} maxLength={MAX_REPORT_NOTE} rows={3} onChange={(event) => setNote(event.target.value)} />
      </label>
      <label className="rp-pick rp-block">
        <input type="checkbox" checked={block} onChange={(event) => setBlock(event.target.checked)} />
        <span>
          {t("report.block")}
          <small>{t("report.blockNote")}</small>
        </span>
      </label>
      <p className="rp-sub">{t("report.card.notTold")}</p>
      {send.isError ? (
        <p className="sh-note error" role="alert">
          {t("report.failed")}
        </p>
      ) : null}
      <div className="dm-btns rp-end">
        <button
          type="button"
          className="dm-btn accent"
          disabled={!reason || send.isPending}
          onClick={() => reason && send.mutate({ aid, reason, note, block })}
        >
          {t(send.isPending ? "report.sending" : "report.send")}
        </button>
        <button type="button" className="dm-btn" disabled={send.isPending} onClick={onClose}>
          {t("report.cancel")}
        </button>
      </div>
    </>
  );
}
