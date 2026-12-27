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
  const [picked, setPicked] = useState<string | null>(null);

  const received = conversation.messages.filter((m) => !m.mine).reverse();
  // Only a sender that checked out: the request asks the AI for the same.
  const answerable = received.filter((m) => readings[m.entry.id]?.checked === "verified");
  const target = (answerable.find((m) => m.entry.id === picked) ?? answerable[0])?.entry ?? null;
  const checking = received.some((m) => (readings[m.entry.id]?.state ?? "loading") === "loading");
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
      {target && text ? (
        <>
          {waiting > 0 ? <p className="dm-ask-note">{t("askMyAi.replyExists", { count: waiting })}</p> : null}
          <label className="ask-my-ai-pick">
            {t("askMyAi.replyTo")}
            <select value={target.id} onChange={(event) => setPicked(event.target.value)}>
              {answerable.map(({ entry }) => (
                <option key={entry.id} value={entry.id}>
                  {nameOf(entry.id, entry.created_at)}
                </option>
              ))}
            </select>
          </label>
          <p>{t("askMyAi.replyDesc")}</p>
          <AskAi key={target.id} text={text} label={t("aiRequest.copy")} primary testId="dm-ask-copy" beside={close} />
          <p>{t("askMyAi.replyOld")}</p>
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
