"use client";

// One conversation as chat bubbles (docs/35 §2 "会話"): requests as inline
// cards, AI drafts inline, and a composer at the bottom.

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type { A2AProtocolType } from "@nexusinbox/core/a2a";
import { parseProtocolBody, type A2AProtocolBlock } from "../protocol/parseProtocolBody";
import { ProtocolMessageRouter } from "../protocol/ProtocolMessageRouter";
import { sendProtocolReply } from "../protocol/sendProtocolReply";
import {
  AttachmentList,
  BlockSenderPanel,
  MessageUnavailableCard,
  summariseReply,
  type BlockStatus,
} from "../ConversationThread";
import type { A2ARespondPayload } from "../../../lib/protocol/a2aReply";
import {
  queryKeys as apiQueryKeys,
  useAgentCredentialsQuery,
  useAgentDraftsQuery,
  useAuditLogQuery,
  useContactsQuery,
  useDeleteAgentDraftMutation,
  useSendAgentDraftMutation,
  useSendMessageMutation,
  useUpdateMessageStatusMutation,
} from "../../../lib/api/hooks";
import { forgetTopic } from "../../../lib/agents/card";
import { defaultApiClient } from "../../../lib/api/client";
import type {
  Agent,
  AgentDraft,
  MessageContentResponse,
  MessageIndexEntry,
} from "../../../lib/api/types";
import {
  decryptEnvelopeText,
  encryptEnvelopeText,
  ENCRYPTED_PLACEHOLDER,
  generateContentKey,
} from "../../../lib/crypto/envelope";
import {
  isValidX25519PublicKeyB64Url,
  wrapContentKeyForRecipient,
  wrapContentKeyForSender,
} from "../../../lib/crypto/keywrap";
import {
  openDraftHere,
  draftDeviceWraps,
  senderCopyForDraft,
  type OpenedDraft,
} from "../../../lib/crypto/review-key";
import {
  getSigningPrivateKey,
  hasSigningPrivateKeyMaterial,
} from "../../../lib/crypto/signing-keyring";
import {
  agentDids,
  avatarColorIndex,
  avatarInitial,
  type Conversation,
} from "../../../lib/inbox/conversations";
import { decryptMessageBody, type ViewerKey } from "../../../lib/inbox/decrypt-message";
import { deviceWraps, isSendStop, planSend, sendSigning, type SendStop } from "../../../lib/crypto/device-wraps";
import { StoppedNote } from "../RestrictionNotice";
import { useStopped } from "../../../lib/account/restriction";
import { SendStopNotice } from "./SendStopNotice";
import { ConfirmationPanel } from "../ConfirmationPanel";
import { checkReceived, receivedGone, receivedNoList, receivedWarns, type ReceivedCheck } from "../../../lib/agents/sender-check";
import { formatThreadExport, threadExportFileName } from "../../../lib/inbox/thread-export";
import { useTranslation, type Locale } from "../../../lib/i18n";
import { localDeviceDid, readableElsewhere } from "../../../lib/agents/local-device";
import { elsewhereText } from "../AgentDevices";
import { conversationRequests, type RequestMessage, type RequestSummary } from "@nexusinbox/core/request-state";
import { cardStandings } from "../../../lib/inbox/card-standing";
import { AskReply, canAskReply } from "./AskReply";
import { RequestPanel } from "./RequestPanel";
import { TroubleDialog } from "./TroubleDialog";
import { useNow } from "../AgentStatusCard";

// Same bound as the list's preview decrypt: the X25519 unwrap hits
// IndexedDB, so more in parallel only adds in-flight fetches.
const DECRYPT_CONCURRENCY = 4;

/** Round face: initial on a colour from the DID, with a small 🤖. */
export function Avatar({
  did,
  name,
  small,
  large,
}: {
  did: string;
  name: string;
  small?: boolean;
  /** The agent profile's big face. */
  large?: boolean;
}) {
  return (
    <span
      className={`dm-av dm-c${avatarColorIndex(did)}${small ? " sm" : ""}${large ? " lg" : ""}`}
      aria-hidden="true"
    >
      {avatarInitial(name)}
      <span className="dm-bot">🤖</span>
    </span>
  );
}

type Rendered = {
  state: "loading" | "readable" | "no_key" | "error";
  text: string;
  subject: string;
  protocol: A2AProtocolBlock | null;
  key: ViewerKey | null;
  /** Who sent it, for received messages (docs/40 §14.5): what is shown. */
  sender?: ReceivedCheck;
  /**
   * The same check for every message, the person's own copies included:
   * what request states rest on. Not marking one's own copies is a display
   * choice; it does not mean they were checked (review 2026-11-17).
   */
  checked?: ReceivedCheck;
};

const LOADING: Rendered = { state: "loading", text: "", subject: "", protocol: null, key: null };

/** The conversation's line for an auto-reply left to the person (docs/40 §13.3, §14.5). */
function autoSkippedKey(reason: string): string {
  if (reason === "root_changed") return "sendStop.autoSkippedChanged";
  if (reason === "no_device") return "sendStop.autoSkippedNoDevice";
  if (reason === "no_list") return "sendStop.autoSkippedNoList";
  if (reason === "altered" || reason === "not_listed") return "sendStop.autoSkippedUnchecked";
  if (reason === "unsigned") return "sendStop.autoSkippedOld";
  if (reason === "stale") return "sendStop.autoSkippedStale";
  return "sendStop.autoSkippedBroken";
}

/** Why a received message's sender did not check out. */
function unverifiedReasonKey(check: ReceivedCheck | undefined): string {
  if (check === "not_listed") return "senderCheck.notListed";
  if (check === "root_changed") return "senderCheck.rootChanged";
  if (check === "broken") return "senderCheck.broken";
  if (check === "downgraded") return "senderCheck.downgraded";
  if (check === "missing_signature") return "senderCheck.missingSignature";
  return "senderCheck.altered";
}

function dayLabel(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleDateString(locale === "ja" ? "ja-JP" : "en-US", {
    month: "long",
    day: "numeric",
    weekday: "short",
  });
}

function timeLabel(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleTimeString(locale === "ja" ? "ja-JP" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ConversationView({
  conversation,
  topic,
  name,
  subLine,
  isContact,
  archiveView,
  agents,
  nameFor,
  onBack,
  onArchived,
}: {
  conversation: Conversation;
  /** What the composer starts with, from the other side's card. */
  topic: string;
  name: string;
  subLine: string | null;
  isContact: boolean;
  archiveView: boolean;
  agents: Agent[];
  /** Display name for any DID in this conversation (for the saved text). */
  nameFor: (did: string, serverLabel: string | null) => string;
  onBack: () => void;
  onArchived: () => void;
}) {
  const { t, locale } = useTranslation();
  const queryClient = useQueryClient();
  const updateStatus = useUpdateMessageStatusMutation();
  const sendMessage = useSendMessageMutation();
  const stopped = useStopped();
  const threadRef = useRef<HTMLDivElement>(null);
  // A protocol reply stopped by the other agent's device list (docs/40 §12.5).
  const [protocolStop, setProtocolStop] = useState<{
    stop: SendStop;
    retry: (root: string) => Promise<void>;
  } | null>(null);
  // Answering a request whose sender could not be verified asks once
  // (docs/40 §14.7): the card waits on this.
  const [confirming, setConfirming] = useState<{ id: string; settle: (ok: boolean) => void } | null>(null);
  const confirmUnverified = (id: string) =>
    new Promise<void>((resolve, reject) => {
      setConfirming({
        id,
        settle: (ok) => (ok ? resolve() : reject(new Error(t("senderCheck.notSent")))),
      });
    });
  const settleConfirm = (ok: boolean) => {
    confirming?.settle(ok);
    setConfirming(null);
  };
  // An auto-reply a browser or the computer did not send to them, as the
  // server recorded it (docs/40 §13.3).
  const skips = useAuditLogQuery({ event: "auto_reply_skipped", limit: 50 }, { refetchInterval: 30_000 });
  const autoReplySkip = useMemo(() => {
    const found = skips.data?.events.find((e) => e.detail?.sender_did === conversation.counterpartDid);
    if (!found) return null;
    // Once the person has written to them since, the line has done its job.
    const answered = conversation.messages.some((m) => m.mine && Date.parse(m.entry.created_at) > Date.parse(found.created_at));
    return answered ? null : { reason: String(found.detail.reason ?? "") };
  }, [skips.data, conversation.counterpartDid, conversation.messages]);

  const [rendered, setRendered] = useState<Record<string, Rendered>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [troubleOpen, setTroubleOpen] = useState(false);
  // The confirmation number with them (docs/40 §16.2).
  const [confirmOpen, setConfirmOpen] = useState(false);
  const contactsQuery = useContactsQuery();
  const contact =
    contactsQuery.data?.contacts.find((c) => c.did === conversation.counterpartDid && c.readable) ?? null;
  const [blockStatus, setBlockStatus] = useState<BlockStatus | null>(null);
  const [archiveError, setArchiveError] = useState(false);

  const messages = conversation.messages;

  // This browser was added to the agent later (docs/40 §17.4): what came
  // before was not wrapped for it.
  const [addedBrowser, setAddedBrowser] = useState(false);
  // Otherwise, where it can be read: the agent's other devices, when a
  // browser is among them.
  const [elsewhere, setElsewhere] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const own = conversation.ownAgent;
    void localDeviceDid(own ?? undefined).then((did) => {
      if (cancelled) return;
      setAddedBrowser(!!own && !!did && did !== own.did);
      const other = readableElsewhere(own ?? undefined, did);
      setElsewhere(other ? elsewhereText(t, other) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [conversation.ownAgent, t]);

  // Mark the counterpart's unread messages read once the conversation is open.
  const markedRef = useRef(new Set<string>());
  useEffect(() => {
    for (const m of messages) {
      if (m.mine || m.entry.status !== "unread" || markedRef.current.has(m.entry.id)) continue;
      markedRef.current.add(m.entry.id);
      updateStatus.mutate({ id: m.entry.id, status: "read" });
    }
  }, [messages]);

  // Fetch and decrypt every message not done yet, a few at a time. A ref
  // tracks what is done, so a re-run (new message, status change) neither
  // repeats finished work nor drops messages a cancelled run left behind.
  const doneRef = useRef(new Set<string>());
  useEffect(() => {
    const queue = messages.filter((m) => !doneRef.current.has(m.entry.id));
    if (queue.length === 0) return;
    let cancelled = false;
    const worker = async () => {
      while (!cancelled) {
        const m = queue.shift();
        if (!m) return;
        let result: Rendered;
        try {
          const content = await queryClient.fetchQuery<MessageContentResponse>({
            queryKey: apiQueryKeys.messageContent(m.entry.id),
            queryFn: () => defaultApiClient.getMessageContent(m.entry.id),
            staleTime: 30_000,
          });
          const body = await decryptMessageBody(content, m.entry, m.mine, conversation.ownDids);
          // Who sent it (docs/40 §14.5), checked for the person's own copies
          // too (the server keeps those as well); only received ones are marked.
          const checked = await checkReceived(content, agents).catch(() => "unchecked" as const);
          const sender = m.mine ? undefined : checked;
          if (body.state === "readable" && body.key) {
            const parsed = parseProtocolBody(body.text, content.content_type ?? null);
            let subject = "";
            if (m.entry.subject_encrypted) {
              const s = await decryptEnvelopeText(
                m.entry.subject_encrypted,
                body.key.encryptedKey,
                body.key.did,
              );
              subject = s === ENCRYPTED_PLACEHOLDER ? "" : s;
            }
            result = {
              state: "readable",
              text: parsed?.body ?? body.text,
              subject,
              protocol: parsed?.protocol ?? null,
              key: body.key,
              sender,
              checked,
            };
          } else {
            result = { ...LOADING, state: body.state === "readable" ? "error" : body.state, sender, checked };
          }
        } catch {
          result = { ...LOADING, state: "error" };
        }
        if (cancelled) return;
        doneRef.current.add(m.entry.id);
        setRendered((prev) => ({ ...prev, [m.entry.id]: result }));
      }
    };
    void Promise.all(Array.from({ length: DECRYPT_CONCURRENCY }, worker));
    return () => {
      cancelled = true;
    };
  }, [messages, conversation.ownDids, queryClient, agents]);

  // Keep the newest message in view while bodies load, unless the person
  // scrolled up to read.
  const stickToBottom = useRef(true);
  useEffect(() => {
    const el = threadRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, rendered]);

  // Where each request in this conversation stands (docs/41 §7.3), from the
  // messages this browser has read and checked. Not yet read, unreadable or
  // not yet checked ones make it "not fully confirmed".
  const now = useNow(15_000);
  const requestFacts = useMemo(() => {
    const facts: RequestMessage[] = [];
    let incomplete = false;
    let loading = false;
    for (const m of messages) {
      const r = rendered[m.entry.id];
      if (!r || r.state === "loading" || r.state !== "readable" || r.checked === "unchecked") {
        incomplete = true;
        loading ||= !r || r.state === "loading";
        continue;
      }
      const p = r.protocol;
      facts.push({
        id: m.entry.id,
        at: m.entry.created_at,
        mine: m.mine,
        verified: r.checked === "verified",
        protocol: p
          ? {
              id: p.id,
              type: p.type,
              action: p.action,
              reply_to: p.reply_to,
              payload: p.payload as NonNullable<RequestMessage["protocol"]>["payload"],
            }
          : null,
        auto_reply: m.mine
          ? null
          : { claimed_at: m.entry.auto_reply_claimed_at ?? null, sent_at: m.entry.auto_reply_sent_at ?? null },
      });
    }
    const out = conversationRequests(facts, new Date(now).toISOString());
    return { facts: out, incomplete, standings: cardStandings(out, loading) };
  }, [messages, rendered, now]);
  // Messages marked in the conversation, and the newest of each reason: the
  // explanation is given there, once.
  const { marked, explained } = useMemo(() => {
    const ids = new Set<string>();
    const newest = new Map<string, string>();
    for (const m of messages) {
      const sender = rendered[m.entry.id]?.sender;
      if (m.mine || !receivedWarns(sender)) continue;
      ids.add(m.entry.id);
      newest.set(receivedGone(sender) ? String(sender) : "alarm", m.entry.id);
    }
    return { marked: ids, explained: new Set(newest.values()) };
  }, [messages, rendered]);
  // A request's title, from its first message's payload.
  const requestTitle = (request: RequestSummary): string | null => {
    for (const m of messages) {
      const p = rendered[m.entry.id]?.protocol;
      if (p?.id !== request.request_id) continue;
      const payload = p.payload as { event_title?: unknown; title?: unknown };
      const title = typeof payload.event_title === "string" ? payload.event_title : payload.title;
      return typeof title === "string" && title.trim() ? title : null;
    }
    return null;
  };
  const titleFor = (messageId: string): string | null => {
    const request = requestFacts.facts.requests.find((r) => r.evidence.includes(messageId));
    return request ? requestTitle(request) : null;
  };
  const openMessage = (messageId: string) => {
    document.getElementById(`dm-item-${messageId}`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  // Messages an AI drafted and the person sent (agent_draft_sent), by id.
  const draftSends = useAuditLogQuery({ event: "agent_draft_sent", limit: 100 }, { refetchInterval: 60_000 });
  const fromDraftIds = useMemo(
    () =>
      new Set(
        (draftSends.data?.events ?? [])
          .map((e) => e.detail?.message_id)
          .filter((id): id is string => typeof id === "string"),
      ),
    [draftSends.data],
  );

  // My replies the auto-reply sent, by their message id.
  const autoReplyIds = useMemo(
    () =>
      new Set(
        messages
          .map((m) => m.entry.auto_reply_message_id)
          .filter((id): id is string => Boolean(id)),
      ),
    [messages],
  );

  async function handleProtocolRespond(
    entry: MessageIndexEntry,
    protocolType: A2AProtocolType,
    originalProtocolId: string,
    subjectText: string,
    reply: A2ARespondPayload,
    acceptRoot?: string,
  ): Promise<void> {
    const replySubject = subjectText.startsWith("Re:")
      ? subjectText
      : `Re: ${subjectText || t("common.noSubject")}`;
    setProtocolStop(null);
    // This browser's device of the agent signs (docs/40 §17.4).
    const own = conversation.ownAgent;
    const deviceDid = (await localDeviceDid(own ?? undefined)) ?? entry.recipient_did;
    try {
      await sendProtocolReply({
      protocolType,
      reply,
      threadId: entry.thread_id ?? entry.id,
      originalProtocolId,
      subject: replySubject,
      bodySummary: summariseReply(reply, t, locale),
      viewerAgentDid: deviceDid,
      proposerDid: entry.sender_did,
      senderEncryptionKey:
        own?.devices?.find((d) => d.did === deviceDid)?.encryption_public_key ?? own?.encryption_key,
      sendMessage: sendMessage.mutateAsync,
      acceptRoot,
      });
    } catch (error) {
      if (isSendStop(error)) {
        setProtocolStop({
          stop: error,
          retry: (root) =>
            handleProtocolRespond(entry, protocolType, originalProtocolId, subjectText, reply, root),
        });
        // The card shows this; the notice below says why.
        throw new Error(t("sendStop.cardNote"));
      }
      throw error;
    }
  }

  const handleArchive = async () => {
    setMenuOpen(false);
    setArchiveError(false);
    const results = await Promise.allSettled(
      messages.map((m) => updateStatus.mutateAsync({ id: m.entry.id, status: "archived" })),
    );
    if (results.some((r) => r.status === "rejected")) {
      setArchiveError(true);
      return;
    }
    onArchived();
  };

  // Save what this browser decrypted as a text file, so people can keep a
  // conversation past the server's 90-day retention (docs/28 §5 P2-7).
  const handleSave = () => {
    setMenuOpen(false);
    const savedAt = new Date();
    const firstSubject = messages.map((m) => rendered[m.entry.id]?.subject).find(Boolean);
    const text = formatThreadExport({
      subject: firstSubject || name,
      savedAt,
      notDecryptedNote: t("inbox.exportNotDecrypted"),
      messages: messages.map(({ entry }) => {
        const r = rendered[entry.id];
        const readable = r?.state === "readable";
        return {
          senderLabel: nameFor(entry.sender_did, entry.sender_label),
          senderDid: entry.sender_did,
          recipientLabel: nameFor(entry.recipient_did, entry.recipient_label),
          recipientDid: entry.recipient_did,
          createdAt: entry.created_at,
          subject: r?.subject ?? "",
          body: readable ? r.text : null,
          protocol: readable ? r.protocol : null,
        };
      }),
    });
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = threadExportFileName(savedAt);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Asking the person's own AI for a reply (docs/54 P1-2), once a computer
  // is connected: without one no AI can read this agent's messages.
  const credentialsQuery = useAgentCredentialsQuery();
  const [askOpen, setAskOpen] = useState(false);
  const canAsk = canAskReply(conversation, credentialsQuery.data?.credentials);

  const latestReceived = conversation.latestReceived;
  // For someone else's messages, not for one's own agents'.
  const canGetHelp =
    !!latestReceived && !agents.some((a) => agentDids(a).includes(conversation.counterpartDid));
  let lastDay = "";
  // A subject is shown when it changes, not on every reply.
  let lastSubject = "";
  const bareSubject = (subject: string) => subject.replace(/^(re:\s*)+/i, "").trim();

  return (
    <div className="dm-conv">
      <header className="dm-conv-head">
        <button type="button" className="dm-icon-btn dm-back" onClick={onBack} aria-label={t("messages.back")}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
        </button>
        <Avatar did={conversation.counterpartDid} name={name} small />
        <div className="dm-conv-who">
          <h2 title={name}>{name}</h2>
          {subLine ? <div className="dm-sub">{subLine}</div> : null}
        </div>
        <div className="dm-menu-wrap">
          <button
            type="button"
            className="dm-icon-btn"
            aria-label={t("messages.more")}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            data-testid="conversation-menu"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          </button>
          {menuOpen ? (
            <>
              <button
                type="button"
                className="dm-menu-backdrop"
                aria-label={t("nav.closeMenu")}
                onClick={() => setMenuOpen(false)}
              />
              <div className="dm-menu" role="menu">
                {!archiveView ? (
                  <button type="button" role="menuitem" onClick={() => void handleArchive()}>
                    {t("messages.archive")}
                  </button>
                ) : null}
                {!isContact ? (
                  <Link
                    role="menuitem"
                    href={`/contacts?add=${encodeURIComponent(conversation.counterpartDid)}`}
                    data-testid="conversation-add-contact"
                  >
                    {t("messages.addContact")}
                  </Link>
                ) : null}
                {conversation.ownAgent ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setConfirmOpen(true);
                    }}
                    data-testid="conversation-confirmation"
                  >
                    {t("confirm.menu")}
                  </button>
                ) : null}
                {latestReceived ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setBlockStatus(null);
                      setBlockOpen(true);
                    }}
                    data-testid="conversation-block-sender"
                  >
                    {t("messages.block")}
                  </button>
                ) : null}
                {canGetHelp ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      setTroubleOpen(true);
                    }}
                    data-testid="conversation-trouble"
                  >
                    {t("trouble.title")}
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSave}
                  title={t("inbox.saveThreadTooltip")}
                  data-testid="conversation-save"
                >
                  {t("messages.save")}
                </button>
              </div>
            </>
          ) : null}
        </div>
      </header>

      {troubleOpen && latestReceived ? (
        <TroubleDialog
          messageId={latestReceived.id}
          onSave={messages.some(({ entry }) => rendered[entry.id]?.state === "readable") ? handleSave : null}
          onClose={() => setTroubleOpen(false)}
        />
      ) : null}

      {/* The requests in this conversation and where they stand (docs/41 §7.3). */}
      <RequestPanel
        facts={requestFacts.facts}
        incomplete={requestFacts.incomplete}
        marked={marked}
        name={name}
        titleOf={requestTitle}
        onOpen={openMessage}
      />
      <div
        className="dm-thread"
        ref={threadRef}
        onScroll={(event) => {
          const el = event.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {confirmOpen && conversation.ownAgent ? (
          <div className="dm-status" style={{ textAlign: "left" }}>
            <ConfirmationPanel
              counterpart={contact?.aid ?? conversation.counterpartDid}
              name={name}
              ownAgent={conversation.ownAgent}
              contact={contact}
            />
            <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => setConfirmOpen(false)}>
              {t("sendStop.close")}
            </button>
          </div>
        ) : null}
        {blockOpen && latestReceived ? (
          <BlockSenderPanel
            messageId={latestReceived.id}
            onClose={() => setBlockOpen(false)}
            onResult={setBlockStatus}
          />
        ) : null}
        {blockStatus && !blockOpen ? (
          <p className={"dm-status" + (blockStatus.kind === "error" ? " error" : "")} role="status">
            {blockStatus.text}
          </p>
        ) : null}
        {archiveError ? (
          <p className="dm-status error" role="alert">
            {t("messages.archiveFailed")}
          </p>
        ) : null}

        <div className="dm-sys">{t("messages.encryptedNotice")}</div>

        {messages.map(({ entry, mine }) => {
          const r = rendered[entry.id] ?? LOADING;
          const day = dayLabel(entry.created_at, locale);
          const showDay = day !== lastDay;
          lastDay = day;
          const isAutoReply = mine && autoReplyIds.has(entry.id);
          const time = timeLabel(entry.created_at, locale);
          const subject = r.protocol ? "" : bareSubject(r.subject);
          const showSubject = subject !== "" && subject !== lastSubject;
          if (subject) lastSubject = subject;

          let body: React.ReactNode;
          if (r.state === "loading") {
            body = <div className="dm-bubble muted">{t("messages.loadingBody")}</div>;
          } else if (r.state === "readable" && r.protocol) {
            const protocol = r.protocol;
            body = (
              <div className="dm-card">
                <ProtocolMessageRouter
                  protocol={protocol}
                  bodyText={r.text}
                  // One's own copies are shown as sent unless they fail the check.
                  unverified={mine ? receivedWarns(r.checked) : r.sender !== "verified"}
                  standing={requestFacts.standings.get(entry.id)}
                  title={titleFor(entry.id)}
                  context={{
                    // My own requests are never answerable from my side.
                    folder: mine ? "sent" : entry.folder,
                    threadId: entry.thread_id ?? null,
                    originalProtocolId: protocol.id,
                  }}
                  onRespond={
                    mine || stopped
                      ? undefined
                      : (reply) =>
                          // Not checked just now (the lookup failed) asks too:
                          // a forged sender must not slip through an outage.
                          receivedWarns(r.sender) || r.sender === "unchecked"
                            ? confirmUnverified(entry.id).then(() =>
                                handleProtocolRespond(entry, protocol.type, protocol.id, r.subject, reply),
                              )
                            : handleProtocolRespond(entry, protocol.type, protocol.id, r.subject, reply)
                  }
                />
                {confirming?.id === entry.id ? (
                  <div className="dm-confirm" role="alertdialog" data-testid="sender-unverified-confirm">
                    {r.sender === "unchecked" ? t("senderCheck.confirmBodyUnchecked") : t("senderCheck.confirmBody")}
                    <div className="dm-confirm-actions">
                      <button type="button" className="danger" onClick={() => settleConfirm(true)}>
                        {t("senderCheck.confirmSend")}
                      </button>
                      <button type="button" onClick={() => settleConfirm(false)}>
                        {t("senderCheck.confirmCancel")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          } else if (r.state === "readable") {
            body = <div className="dm-bubble">{r.text}</div>;
          } else if (mine) {
            body = <div className="dm-bubble muted">{t("messages.mineLocked")}</div>;
          } else {
            body = (
              <MessageUnavailableCard
                state={r.state === "no_key" ? "unavailable_on_this_device" : "decrypt_failed"}
                messageId={entry.id}
                recipientDid={entry.recipient_did}
                beforeAdded={addedBrowser}
                elsewhere={elsewhere}
              />
            );
          }

          return (
            <div key={entry.id} className="dm-item" id={`dm-item-${entry.id}`}>
              {showDay ? <div className="dm-sys">{day}</div> : null}
              <div className={"dm-msg" + (mine ? " mine" : "")} data-testid="dm-message">
                {mine ? null : <Avatar did={conversation.counterpartDid} name={name} small />}
                <div className={"dm-msg-body" + (!mine && receivedWarns(r.sender) ? " unverified" : "") + (!mine && receivedGone(r.sender) ? " gone" : "")}>
                  {!mine && receivedGone(r.sender) ? (
                    <div className="dm-unverified" role="note" data-testid="sender-gone">
                      <b>{t(r.sender === "former_agent" ? "senderCheck.formerTitle" : "senderCheck.goneTitle")}</b>
                      {explained.has(entry.id)
                        ? t(r.sender === "former_agent" ? "senderCheck.formerBody" : "senderCheck.goneBody")
                        : null}
                    </div>
                  ) : !mine && receivedWarns(r.sender) ? (
                    <div className="dm-unverified" role="note" data-testid="sender-unverified">
                      <b>{t("senderCheck.warnTitle")}</b>
                      {explained.has(entry.id) ? t("senderCheck.warnBody") : null}
                      <details>
                        <summary>{t("senderCheck.why")}</summary>
                        {t(unverifiedReasonKey(r.sender))} {t("senderCheck.whyWho")}
                      </details>
                    </div>
                  ) : null}
                  {showSubject ? <div className="dm-subject">{r.subject}</div> : null}
                  {body}
                  {r.state === "readable" && r.key ? (
                    <AttachmentList
                      messageId={entry.id}
                      recipientDid={r.key.did}
                      encryptedKey={r.key.encryptedKey}
                    />
                  ) : null}
                  <div className="dm-meta">
                    {isAutoReply ? `${t("messages.autoReplyMark")} · ` : ""}
                    {mine && !isAutoReply && fromDraftIds.has(entry.id) ? `${t("requests.originDraft")} · ` : ""}
                    {time}
                    {!mine && r.sender === "unchecked" ? (
                      <span className="dm-oldformat" data-testid="sender-unchecked">
                        {` · ${t("senderCheck.uncheckedNote")}`}
                      </span>
                    ) : null}
                    {!mine && receivedNoList(r.sender) ? (
                      <span className="dm-oldformat" data-testid="sender-no-list">
                        {` · ${t("senderCheck.noListNote")}`}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {autoReplySkip ? (
          <div className="dm-sys" data-testid="auto-reply-skipped">
            {t(autoSkippedKey(autoReplySkip.reason))}
          </div>
        ) : null}

        <ConversationDrafts conversation={conversation} agents={agents} name={name} />
        {protocolStop ? (
          <SendStopNotice
            stop={protocolStop.stop}
            ownAgent={conversation.ownAgent}
            name={name}
            onClose={() => setProtocolStop(null)}
            onAccept={(root) => void protocolStop.retry(root).catch(() => undefined)}
          />
        ) : null}
      </div>

      {canAsk && askOpen ? (
        <AskReply
          conversation={conversation}
          readings={rendered}
          onClose={() => setAskOpen(false)}
        />
      ) : null}
      <Composer
        onAskAi={canAsk && !askOpen ? () => setAskOpen(true) : undefined}
        ownDid={conversation.ownDid}
        ownDids={conversation.ownDids}
        ownAgent={conversation.ownAgent}
        counterpart={conversation.counterpartDid}
        name={name}
        threadId={conversation.threadId ?? conversation.latest.entry.id}
        replyToId={conversation.latestReceived?.id ?? null}
        topic={topic}
      />
    </div>
  );
}

/**
 * A conversation with no messages yet (new conversation, docs/35 §2):
 * the header and the composer. `counterpart` may be an AID; the composer
 * resolves it before sending.
 */
export function EmptyConversationView({
  ownAgent,
  topic,
  counterpart,
  avatarDid,
  name,
  subLine,
  onBack,
}: {
  ownAgent: Agent;
  /** What the composer starts with, from the other side's card. */
  topic: string;
  counterpart: string;
  /** DID for the avatar colour, once known. */
  avatarDid: string;
  name: string;
  subLine: string | null;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="dm-conv">
      <header className="dm-conv-head">
        <button type="button" className="dm-icon-btn dm-back" onClick={onBack} aria-label={t("messages.back")}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
        </button>
        <Avatar did={avatarDid} name={name} small />
        <div className="dm-conv-who">
          <h2 title={name}>{name}</h2>
          {subLine ? <div className="dm-sub">{subLine}</div> : null}
        </div>
      </header>
      <div className="dm-thread">
        <div className="dm-sys">{t("messages.encryptedNotice")}</div>
        <div className="dm-empty">{t("messages.emptyConversation", { agent: ownAgent.label })}</div>
      </div>
      <Composer
        ownDid={ownAgent.did}
        ownDids={Array.from(new Set([ownAgent.did, ...(ownAgent.dids ?? [])]))}
        ownAgent={ownAgent}
        counterpart={counterpart}
        name={name}
        threadId={null}
        replyToId={null}
        topic={topic}
      />
    </div>
  );
}

/** AI drafts for this pair, inline as dashed cards (docs/33 §9, docs/35 §2). */
function ConversationDrafts({
  conversation,
  agents,
  name,
}: {
  conversation: Conversation;
  agents: Agent[];
  name: string;
}) {
  const { t } = useTranslation();
  const draftsQuery = useAgentDraftsQuery();
  const sendDraft = useSendAgentDraftMutation();
  const stopped = useStopped();
  const deleteDraft = useDeleteAgentDraftMutation();
  const [opened, setOpened] = useState<Record<string, OpenedDraft | null>>({});
  const [status, setStatus] = useState("");
  const [sendStop, setSendStop] = useState<{ draftId: string; stop: SendStop } | null>(null);

  const ownAid = conversation.ownAgent?.aid;
  const drafts = useMemo(
    () =>
      (draftsQuery.data?.drafts ?? []).filter(
        (d) =>
          (d.aid === ownAid || conversation.ownDids.includes(d.sender_did)) &&
          d.recipient_did === conversation.counterpartDid,
      ),
    [draftsQuery.data, ownAid, conversation.ownDids, conversation.counterpartDid],
  );
  useEffect(() => {
    const missing = drafts.filter((d) => !(d.id in opened));
    if (missing.length === 0) return;
    let cancelled = false;
    Promise.all(missing.map(async (d) => [d.id, await openDraftHere(d)] as const)).then(
      (pairs) => {
        if (!cancelled) setOpened((prev) => ({ ...prev, ...Object.fromEntries(pairs) }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [drafts, opened]);

  if (drafts.length === 0) return null;

  const handleSend = async (draft: AgentDraft, acceptRoot?: string) => {
    setStatus("");
    setSendStop(null);
    try {
      const senderEncryptedKey = await senderCopyForDraft(draft, opened[draft.id], agents);
      const wraps = await draftDeviceWraps(draft, opened[draft.id], acceptRoot);
      await sendDraft.mutateAsync({ id: draft.id, senderEncryptedKey, ...wraps });
    } catch (error) {
      if (isSendStop(error)) {
        setSendStop({ draftId: draft.id, stop: error });
        return;
      }
      setStatus(t("agentDrafts.sendFailed"));
    }
  };

  const handleDiscard = async (draft: AgentDraft) => {
    setStatus("");
    try {
      await deleteDraft.mutateAsync(draft.id);
    } catch {
      setStatus(t("agentDrafts.discardFailed"));
    }
  };

  return (
    <>
      {drafts.map((draft) => {
        const plain = opened[draft.id];
        return (
          <div key={draft.id} className="dm-msg mine" data-testid="dm-draft">
            <div className="dm-draft">
              <h4>
                {draft.via
                  ? t("messages.draftTitleVia", { via: draft.via })
                  : t("messages.draftTitle")}
              </h4>
              {plain === undefined ? (
                <p className="dm-muted">{t("messages.loadingBody")}</p>
              ) : plain ? (
                <>
                  {plain.subject ? <div className="dm-subject">{plain.subject}</div> : null}
                  <p className="dm-draft-body">{plain.body}</p>
                </>
              ) : (
                <p className="dm-muted" data-testid="dm-draft-unreadable">
                  {t("agentDrafts.notHere", { agent: conversation.ownAgent?.label ?? t("agentDrafts.unknownParty") })}
                </p>
              )}
              {sendStop?.draftId === draft.id ? (
                <SendStopNotice
                  stop={sendStop.stop}
                  name={name}
                  ownAgent={conversation.ownAgent}
                  onClose={() => setSendStop(null)}
                  onAccept={(root) => void handleSend(draft, root)}
                />
              ) : null}
              <div className="dm-btns">
                <button
                  type="button"
                  className="dm-btn accent"
                  onClick={() => void handleSend(draft)}
                  disabled={!plain || sendDraft.isPending || stopped !== null}
                >
                  {t("messages.draftSend")}
                </button>
                <button
                  type="button"
                  className="dm-btn"
                  onClick={() => void handleDiscard(draft)}
                  disabled={deleteDraft.isPending}
                >
                  {t("messages.draftDiscard")}
                </button>
              </div>
              <p className="dm-muted">{t("messages.draftNote")}</p>
            </div>
          </div>
        );
      })}
      {status ? (
        <p className="dm-status error" role="alert">
          {status}
        </p>
      ) : null}
    </>
  );
}

/**
 * Plain-text reply from the conversation's own agent. Only for agents whose
 * signing key is in this browser; subject and attachments stay on /compose.
 */
function Composer({
  ownDid,
  ownDids,
  ownAgent,
  counterpart,
  name,
  threadId,
  replyToId,
  topic,
  onAskAi,
}: {
  ownDid: string;
  ownDids: string[];
  ownAgent: Agent | undefined;
  /** The counterpart's DID, or an AID to resolve before sending. */
  counterpart: string;
  /** The counterpart as the person knows them. */
  name: string;
  /** Thread to continue; null starts a new one. */
  threadId: string | null;
  /** Newest received message, for the full form's reply. */
  replyToId: string | null;
  topic: string;
  onAskAi?: () => void;
}) {
  const { t } = useTranslation();
  const sendMessage = useSendMessageMutation();
  const stopped = useStopped();
  const [text, setText] = useState(topic);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(false);
  const [sendStop, setSendStop] = useState<SendStop | null>(null);
  // undefined: still checking; null: no signing key here.
  const [senderDid, setSenderDid] = useState<string | null | undefined>(undefined);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // This browser's active device of the agent (docs/40 §17.4); a
      // removed browser keeps its key but may not send with it.
      if (ownAgent) {
        const local = await localDeviceDid(ownAgent);
        if (!cancelled) setSenderDid(local);
        return;
      }
      for (const did of Array.from(new Set([ownDid, ...ownDids]))) {
        if (await hasSigningPrivateKeyMaterial(did)) {
          if (!cancelled) setSenderDid(did);
          return;
        }
      }
      if (!cancelled) setSenderDid(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [ownDid, ownDids, ownAgent]);

  // Grow with the text, up to the CSS max-height.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [text]);

  const composeHref = replyToId
    ? `/compose?reply=${encodeURIComponent(replyToId)}`
    : `/compose?to=${encodeURIComponent(counterpart)}&as=${encodeURIComponent(ownDid)}`;

  const send = async (acceptRoot?: string) => {
    const body = text.trim();
    if (!body || !senderDid || sending) return;
    setSending(true);
    setError(false);
    setSendStop(null);
    try {
      const resolved = await defaultApiClient.resolveRecipient(counterpart);
      // Only devices their signed list names (docs/40 §12).
      const plan = await planSend(resolved, counterpart, senderDid, { acceptRoot });
      const recipientEncryptionKey = plan.recipient.encryption_public_key;
      if (!recipientEncryptionKey || !isValidX25519PublicKeyB64Url(recipientEncryptionKey)) {
        throw new Error("recipient has no usable encryption key");
      }
      const signingPrivateKey = await getSigningPrivateKey(senderDid);
      if (!signingPrivateKey) throw new Error("signing key missing");
      const contentKey = generateContentKey();
      const encryptedSubject = await encryptEnvelopeText("", { contentKey });
      const encryptedBody = await encryptEnvelopeText(body, { contentKey });
      const wrapped = await wrapContentKeyForRecipient(contentKey, recipientEncryptionKey);
      const senderEncryptedKey = await wrapContentKeyForSender(
        contentKey,
        plan.senderKey ?? ownAgent?.encryption_key,
      );
      // Every device of both agents can read it (docs/38).
      const { encryptedKeys, senderEncryptedKeys } = await deviceWraps(contentKey, plan);
      await sendMessage.mutateAsync({
        senderDid,
        recipientDid: plan.recipient.did,
        subjectEncrypted: encryptedSubject.serialized,
        encryptedContent: encryptedBody.serialized,
        encryptedKey: wrapped.wrappedKey,
        nonce: encryptedBody.nonce,
        signing: sendSigning(signingPrivateKey, plan, ownAgent?.aid),
        threadId,
        senderEncryptedKey,
        encryptedKeys,
        senderEncryptedKeys,
      });
      forgetTopic();
      setText("");
    } catch (err) {
      if (isSendStop(err)) setSendStop(err);
      else setError(true);
    } finally {
      setSending(false);
    }
  };

  const askButton = onAskAi ? (
    <button type="button" className="dm-link" onClick={onAskAi} data-testid="dm-ask-ai">
      {t("askMyAi.reply")}
    </button>
  ) : null;

  if (stopped) {
    return (
      <div className="dm-composer note">
        <StoppedNote />
      </div>
    );
  }

  if (senderDid === undefined) return <div className="dm-composer" />;

  if (senderDid === null) {
    // Another browser of the person can send for it (docs/40 §17.4).
    const other = readableElsewhere(ownAgent, null);
    return (
      <div className="dm-composer note">
        <p>
          {other
            ? t("messages.composerElsewhere", { where: elsewhereText(t, other, "messages.devicesOrComputerTool") })
            : t("messages.composerOnComputer")}
        </p>
        {/* An AI on that computer can still draft a reply. */}
        {askButton ? <div className="dm-composer-foot">{askButton}</div> : null}
      </div>
    );
  }

  return (
    <form
      className="dm-composer"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {sendStop ? (
        <SendStopNotice
          stop={sendStop}
          name={name}
          ownAgent={ownAgent}
          onClose={() => setSendStop(null)}
          onAccept={(root) => void send(root)}
        />
      ) : null}
      <div className="dm-composer-row">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          onChange={(event) => {
            forgetTopic();
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            // Ctrl/Cmd+Enter sends; Enter alone makes a new line.
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={t("messages.composerPlaceholder")}
          aria-label={t("messages.composerPlaceholder")}
          disabled={sending}
          data-testid="dm-composer-input"
        />
        <button
          type="submit"
          className="dm-send"
          disabled={sending || text.trim().length === 0}
          aria-label={t("messages.send")}
          data-testid="dm-composer-send"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <line x1="12" y1="19" x2="12" y2="5" />
            <polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
      </div>
      <div className="dm-composer-foot">
        {error ? (
          <span className="dm-error" role="alert">
            {t("messages.sendFailed")}
          </span>
        ) : null}
        {askButton}
        <Link href={composeHref} className="dm-link">
          {t("messages.composeMore")}
        </Link>
      </div>
    </form>
  );
}
