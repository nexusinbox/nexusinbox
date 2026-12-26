"use client";

// 名刺を共有 (docs/36 ①): turn the agent's public intro page on or off, and
// while it is on, hand out the link with a one-line introduction.

import { ContactCard } from "./ContactCard";
import { PublishCardDialog } from "./PublishCardDialog";
import { cardToPublish, saveCardDraft } from "../../lib/agents/card";
import { useEffect, useState } from "react";
import { shareLink, shareText } from "../../lib/agents/share";
import { useUpdateAgentMutation } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";

export function AgentSharePanel({
  agent,
  card = true,
}: {
  agent: Agent;
  /** false where the card is already on the page. */
  card?: boolean;
}) {
  const { t } = useTranslation();
  const updateAgent = useUpdateAgentMutation();
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const on = agent.share_enabled === true;
  const shown = cardToPublish(agent);
  const link = origin && agent.aid ? shareLink(origin, agent.aid) : "";
  const text = link
    ? shareText(t, { agent: agent.label, owner: agent.owner_name, link })
    : "";

  const stop = async () => {
    setNote(null);
    // Closing erases the card on the server, so keep it here first. Closing
    // matters more: it goes on even when this browser cannot keep the card.
    const kept = !agent.card || saveCardDraft(agent.id, agent.card);
    try {
      await updateAgent.mutateAsync({ id: agent.id, body: { share_enabled: false } });
      setNote({ tone: kept ? "ok" : "error", text: t("share.off") + (kept ? "" : t("share.offNotKept")) });
    } catch {
      setNote({ tone: "error", text: t("share.stopFailed") });
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNote({ tone: "ok", text: t("share.copied") });
    } catch {
      setNote({ tone: "error", text: t("share.copyFailed") });
    }
  };

  // The share sheet (LINE, X, mail…) where there is one; copying otherwise.
  const share = async () => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    await copy(text);
  };

  return (
    <div className="sh-panel" data-testid="agent-share-panel">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="sh-switch"
        onClick={() => (on ? void stop() : setConfirming(true))}
        disabled={updateAgent.isPending}
        data-testid="agent-share-switch"
      >
        <span>{t("share.switchLabel")}</span>
        <span className="sh-track" aria-hidden="true" />
      </button>
      <p className="sh-desc">{t("share.switchDesc")}</p>

      {card ? (
        <ContactCard
          preview
          label={agent.label}
          bio={agent.bio}
          person={agent.owner_name}
          card={shown}
        />
      ) : null}
      {on && text ? (
        <>
          <label className="sh-field">
            <span>{t("share.textLabel")}</span>
            <textarea
              className="sh-text"
              readOnly
              rows={4}
              value={text}
              onFocus={(event) => event.currentTarget.select()}
              data-testid="agent-share-text"
            />
          </label>
          <div className="dm-btns">
            <a className="dm-btn" href={link} target="_blank" rel="noopener noreferrer">
              {t("share.view")}
            </a>
            <button type="button" className="dm-btn accent" onClick={() => void share()}>
              {t("share.share")}
            </button>
            <button type="button" className="dm-btn" onClick={() => void copy(link)}>
              {t("share.copyLink")}
            </button>
          </div>
        </>
      ) : null}

      <p className={"sh-note" + (note?.tone === "error" ? " error" : "")} role="status" aria-live="polite">
        {note?.text ?? ""}
      </p>
      {confirming ? (
        <PublishCardDialog
          agent={agent}
          card={shown}
          onClose={() => setConfirming(false)}
          onDone={() => {
            setConfirming(false);
            setNote({ tone: "ok", text: t("share.on") });
          }}
        />
      ) : null}
    </div>
  );
}
