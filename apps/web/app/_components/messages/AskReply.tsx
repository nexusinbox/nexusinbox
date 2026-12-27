"use client";

// Asks the person's own AI to draft one reply (docs/54 P1-2): copies a
// request naming one received message. Nothing is read, saved or sent here.

import { useState } from "react";
import { draftReplyRequest } from "../../../lib/agents/ai-requests";
import type { ReceivedCheck } from "../../../lib/agents/sender-check";
import { useAgentDraftsQuery } from "../../../lib/api/hooks";
import type { AgentCredential } from "../../../lib/api/types";
import { useTranslation } from "../../../lib/i18n";
import type { Conversation } from "../../../lib/inbox/conversations";
import { agentComputers } from "../../../lib/onboarding/guide-computer";
import { AskAi } from "../AskAi";

type Reading = { state: "loading" | "readable" | "no_key" | "error"; text: string; checked?: ReceivedCheck };

const EXCERPT = 24;

/** Someone else wrote, and a computer of this agent could read it to an AI. */
export function canAskReply(conversation: Conversation, credentials: AgentCredential[] | undefined): boolean {
  const own = conversation.ownAgent;
  return (
    !!own &&
    conversation.latestReceived !== null &&
    !conversation.ownDids.includes(conversation.counterpartDid) &&
    agentComputers(credentials, own.aid).length > 0
  );
}

export function AskReply({
  conversation,
  readings,
  onClose,
}: {
  conversation: Conversation;
  readings: Record<string, Reading>;
  onClose: () => void;
}) {
  const { t, locale } = useTranslation();
  const draftsQuery = useAgentDraftsQuery();
  // The message asked about. Once set only the person changes it: a new
  // message, or another one checked later, must not turn the request into
  // one about something else.
  const [picked, setPicked] = useState<string | null>(null);

  const received = conversation.messages.filter((m) => !m.mine).reverse();
  // Only a sender that checked out: the request asks the AI for the same.
  const answerable = received.filter((m) => readings[m.entry.id]?.checked === "verified");
  const isLoading = (id: string) => (readings[id]?.state ?? "loading") === "loading";
  // To start with, the newest answerable one, once all newer ones are looked at.
  const settled = received.findIndex((m) => isLoading(m.entry.id));
  const first = (settled < 0 ? received : received.slice(0, settled)).find((m) => readings[m.entry.id]?.checked === "verified");
  if (picked === null && first) setPicked(first.entry.id);
  const target = answerable.find((m) => m.entry.id === picked)?.entry ?? null;
  const checking = picked === null ? settled >= 0 : received.some((m) => m.entry.id === picked) && isLoading(picked);
  // The picked one is gone or no longer checks out: the person picks again.
  const pickAgain = picked !== null && !target && !checking && answerable.length > 0;
  const text = target ? draftReplyRequest(t, { aid: conversation.ownAgent?.aid ?? "", messageId: target.id }) : null;
  const waiting = target ? (draftsQuery.data?.drafts ?? []).filter((d) => d.in_reply_to === target.id).length : 0;

  const when = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const nameOf = (id: string, at: string) => {
    const reading = readings[id];
    const line = reading?.state === "readable" ? reading.text.replace(/\s+/g, " ").trim() : "";
    const chars = Array.from(line);
    return `${when.format(new Date(at))}  ${chars.length > EXCERPT ? `${chars.slice(0, EXCERPT).join("")}…` : line}`.trim();
  };
  const close = (
    <button type="button" className="btn" onClick={onClose}>
      {t("askMyAi.close")}
    </button>
  );

  return (
    <section className="dm-ask" aria-label={t("askMyAi.reply")} data-testid="dm-ask">
      <h3>{t("askMyAi.reply")}</h3>
      {(target && text) || pickAgain ? (
        <>
          {pickAgain ? (
            <p className="dm-ask-note" role="status">
              {t("askMyAi.replyGone")}
            </p>
          ) : null}
          {waiting > 0 ? <p className="dm-ask-note">{t("askMyAi.replyExists", { count: waiting })}</p> : null}
          <label className="ask-my-ai-pick">
            {t("askMyAi.replyTo")}
            <select value={target?.id ?? ""} onChange={(event) => setPicked(event.target.value)}>
              {target ? null : (
                <option value="" disabled>
                  {t("askMyAi.pickOne")}
                </option>
              )}
              {answerable.map(({ entry }) => (
                <option key={entry.id} value={entry.id}>
                  {nameOf(entry.id, entry.created_at)}
                </option>
              ))}
            </select>
          </label>
          {target && text ? (
            <>
              <p>
                {t("askMyAi.replyDesc")}{" "}
                <a href="/help#help-ai-reads" target="_blank" rel="noopener">
                  {t("askMyAi.replyWhat")}
                </a>
              </p>
              <AskAi key={target.id} text={text} label={t("aiRequest.copy")} primary testId="dm-ask-copy" beside={close} />
              <p>{t("askMyAi.replyOld")}</p>
            </>
          ) : (
            <div className="ask-ai-row">
              <button type="button" className="btn primary" disabled>
                {t("aiRequest.copy")}
              </button>
              {close}
            </div>
          )}
        </>
      ) : (
        <>
          <p className={checking ? undefined : "dm-ask-note"} role="status">
            {t(checking ? "askMyAi.replyChecking" : "askMyAi.replyUnsure")}
          </p>
          <div className="ask-ai-row">{close}</div>
        </>
      )}
    </section>
  );
}
