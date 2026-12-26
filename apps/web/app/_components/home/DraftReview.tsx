"use client";

// One AI draft, opened from Home (docs/33 §8, §9; docs/41 §6.2). A cloud AI
// cannot send: it leaves a draft, encrypted so that only the devices on the
// agent's signed list can read it (docs/40 §16.3), and the person sends it
// from here.

import { useEffect, useState } from "react";
import { draftRecipientContact } from "../../../lib/agents/draft-recipient";
import { defaultApiClient } from "../../../lib/api/client";
import { useAgentsQuery, useContactsQuery, useDeleteAgentDraftMutation, useSendAgentDraftMutation } from "../../../lib/api/hooks";
import type { AgentDraft } from "../../../lib/api/types";
import { formatPartyLabel, resolveParticipantLabel } from "../../../lib/api/labels";
import { draftDeviceWraps, openDraftHere, senderCopyForDraft, type OpenedDraft } from "../../../lib/crypto/review-key";
import { isSendStop, type SendStop } from "../../../lib/crypto/device-wraps";
import { useTranslation } from "../../../lib/i18n";
import { useStopped } from "../../../lib/account/restriction";
import { StoppedNote } from "../RestrictionNotice";
import { SendStopNotice } from "../messages/SendStopNotice";

export function draftRecipientName(d: AgentDraft, t: (key: string) => string): string {
  return d.recipient_label ? formatPartyLabel(d.recipient_label, t) : t("agentDrafts.unknownParty");
}

export function DraftReview({ draft, onDone }: { draft: AgentDraft; onDone: (text: string) => void }) {
  const { t } = useTranslation();
  const sendDraft = useSendAgentDraftMutation();
  const deleteDraft = useDeleteAgentDraftMutation();
  const stopped = useStopped();
  const agentsQuery = useAgentsQuery();
  // undefined: still opening; null: this browser cannot read it.
  const [plain, setPlain] = useState<OpenedDraft | null | undefined>(undefined);
  const [failed, setFailed] = useState<string | null>(null);
  // A send stopped by the recipient's device list (docs/40 §12.5).
  const [sendStop, setSendStop] = useState<SendStop | null>(null);
  const [sending, setSending] = useState(false);
  const [revision, setRevision] = useState("");
  const [editing, setEditing] = useState(false);
  const [revisionPrompt, setRevisionPrompt] = useState<string | null>(null);
  const [revisionCopied, setRevisionCopied] = useState(false);
  const contactsQuery = useContactsQuery();
  // The agent the recipient's DID belongs to: undefined while looking, null when unknown.
  const [recipientAid, setRecipientAid] = useState<string | null | undefined>(undefined);
  // A recipient outside the contacts takes a second step, in place (docs/41 §14.1).
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRecipientAid(undefined);
    defaultApiClient
      .resolveRecipient(draft.recipient_did)
      .then((served) => {
        if (!cancelled) setRecipientAid(served.aid ?? null);
      })
      .catch(() => {
        if (!cancelled) setRecipientAid(null);
      });
    return () => {
      cancelled = true;
    };
  }, [draft.recipient_did]);

  useEffect(() => {
    let cancelled = false;
    setPlain(undefined);
    setFailed(null);
    setConfirming(false);
    setRevisionPrompt(null);
    setRevisionCopied(false);
    setEditing(false);
    setRevision("");
    void openDraftHere(draft).then((opened) => {
      if (!cancelled) setPlain(opened);
    });
    return () => {
      cancelled = true;
    };
  }, [draft]);

  const senderName = agentsQuery.data?.agents.find((a) => a.did === draft.sender_did || a.dids?.includes(draft.sender_did))?.label ?? draft.sender_label ?? t("agentDrafts.unknownParty");
  const contact = draftRecipientContact(contactsQuery.data?.contacts, draft.recipient_did, recipientAid);
  // undefined while looking: no badge yet, and sending still takes the second step.
  const known = contact === undefined ? undefined : contact !== null;
  const name = contact
    ? formatPartyLabel(resolveParticipantLabel(draft.recipient_did, draft.recipient_label, new Map([[draft.recipient_did, contact]])), t)
    : draftRecipientName(draft, t);

  const send = async (acceptRoot?: string) => {
    if (!plain || sending || deleteDraft.isPending) return;
    setConfirming(false);
    setSending(true);
    setFailed(null);
    setSendStop(null);
    try {
      const senderEncryptedKey = await senderCopyForDraft(draft, plain, agentsQuery.data?.agents ?? []);
      const wraps = await draftDeviceWraps(draft, plain, acceptRoot);
      await sendDraft.mutateAsync({ id: draft.id, senderEncryptedKey, ...wraps });
      onDone(t("agentDrafts.sent"));
    } catch (error) {
      if (isSendStop(error)) {
        setSendStop(error);
        return;
      }
      setFailed(t("agentDrafts.sendFailed"));
    } finally {
      setSending(false);
    }
  };

  const discard = async () => {
    setFailed(null);
    try {
      await deleteDraft.mutateAsync(draft.id);
      onDone(t("agentDrafts.discarded"));
    } catch {
      setFailed(t("agentDrafts.discardFailed"));
    }
  };

  return (
    <div className="home-expand" data-testid="agent-draft-row">
      <div className="home-muted">
        {draft.via ? t("agentDrafts.madeByVia", { via: draft.via, agent: senderName }) : t("agentDrafts.madeBy", { agent: senderName })}
      </div>
      {plain === undefined ? (
        <p className="home-muted">{t("messages.loadingBody")}</p>
      ) : plain ? (
        <div className="home-bubble">
          {plain.subject ? <div className="dm-subject">{plain.subject}</div> : null}
          {plain.body}
        </div>
      ) : (
        <p className="home-muted" data-testid="agent-draft-unreadable">
          {t("agentDrafts.notHere", { agent: senderName })}
        </p>
      )}
      {sendStop ? (
        <SendStopNotice
          stop={sendStop}
          name={name}
          ownAgent={agentsQuery.data?.agents.find((a) => a.aid === draft.aid)}
          onClose={() => setSendStop(null)}
          onAccept={(root) => void send(root)}
        />
      ) : null}
      <div className="draft-to" data-testid="draft-recipient">
        <span className="draft-to-label">{t("agentExperience.to")}</span>
        <b>{name}</b>
        {known === true ? <span className="req-tag done">{t("agentExperience.contactTag")}</span> : null}
        {known === false ? <span className="req-tag stop">{t("agentExperience.unregisteredTag")}</span> : null}
      </div>
      {known === false ? <p className="draft-warn">{t("agentExperience.unregisteredNote")}</p> : null}
      <StoppedNote />
      {confirming ? (
        <div className="draft-confirm" data-testid="draft-confirm">
          <p>{t(known === false ? "agentExperience.confirmUnregistered" : "agentExperience.confirmTo", { name })}</p>
          <div className="home-acts">
            <button type="button" className="home-btn primary" onClick={() => void send()} disabled={!plain || sending || sendDraft.isPending || deleteDraft.isPending || stopped !== null}>
              {t("agentExperience.confirmSend")}
            </button>
            <button type="button" className="home-btn" onClick={() => setConfirming(false)} disabled={sending}>
              {t("agentExperience.cancelSend")}
            </button>
          </div>
        </div>
      ) : (
        <div className="home-acts">
          {/* A contact sends at once; anyone else gets the step above first. */}
          <button type="button" className="home-btn primary" onClick={() => (known === true ? void send() : setConfirming(true))} disabled={!plain || sending || sendDraft.isPending || deleteDraft.isPending || stopped !== null}>
            {t("agentExperience.sendReviewed")}
          </button>
          <button type="button" className="home-btn" onClick={() => setEditing((v) => !v)} aria-expanded={editing} disabled={!plain || sending || deleteDraft.isPending}>
            {t("agentExperience.revise")}
          </button>
          <button type="button" className="home-btn" onClick={() => void discard()} disabled={deleteDraft.isPending || sending || sendDraft.isPending}>
            {t("agentDrafts.discard")}
          </button>
        </div>
      )}
      {editing && plain ? (
        <div className="agent-experience-card">
          <label>
            {t("agentExperience.revisionLabel")}
            <textarea className="input" value={revision} onChange={(event) => { setRevision(event.target.value); setRevisionPrompt(null); setRevisionCopied(false); }} rows={3} />
          </label>
          <p>{t("agentExperience.revisionPrivacy")}</p>
          <button type="button" className="home-btn" disabled={!revision.trim()} onClick={async () => {
            const prompt = t("agentExperience.revisionPrompt", { name, recipient: draft.recipient_did, subject: plain.subject, body: plain.body, changes: revision.trim() });
            setRevisionPrompt(prompt);
            try { await navigator.clipboard.writeText(prompt); setRevisionCopied(true); }
            catch { setRevisionCopied(false); /* The exact prompt stays visible and selectable below. */ }
          }}>{t(revisionCopied ? "agentExperience.copied" : "agentExperience.revisionCopy")}</button>
          {revisionPrompt ? <p className="agent-experience-prompt" role="status" style={{ whiteSpace: "pre-wrap" }}>{revisionPrompt}</p> : null}
        </div>
      ) : null}
      <p className="home-muted" style={{ margin: 0 }}>
        {t("agentDrafts.detailNote")}
      </p>
      {failed ? (
        <p role="status" className="home-note" style={{ margin: 0, color: "var(--danger)" }}>
          {failed}
        </p>
      ) : null}
    </div>
  );
}
