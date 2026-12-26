"use client";

// 名刺を共有 (docs/36 ①): turn the agent's public intro page on or off, and
// while it is on, hand out the link with a one-line introduction.

import { ContactCard } from "./ContactCard";
import { loadCardDraft, saveCardDraft } from "../../lib/agents/card";
import { useEffect, useState } from "react";
import { shareLink, shareText } from "../../lib/agents/share";
import { useAuthSessionQuery, useUpdateAgentMutation } from "../../lib/api/hooks";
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
  const session = useAuthSessionQuery();
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  const on = agent.share_enabled === true;
  const link = origin && agent.aid ? shareLink(origin, agent.aid) : "";
  const text = link
    ? shareText(t, { agent: agent.label, owner: session.data?.user?.display_name, link })
    : "";

  const toggle = async () => {
    setNote(null);
    try {
      if (on) {
        // Closing erases the card on the server, so keep it here first.
        if (agent.card && !saveCardDraft(agent.id, agent.card)) throw new Error("this browser keeps no drafts");
        await updateAgent.mutateAsync({ id: agent.id, body: { share_enabled: false } });
      } else {
        const draft = loadCardDraft(agent.id);
        const result = await updateAgent.mutateAsync({
          id: agent.id,
          body: { share_enabled: true, ...(draft ? { card: draft } : {}) },
        });
        if (draft && result.card) saveCardDraft(agent.id, null);
      }
      setNote({ tone: "ok", text: t(on ? "share.off" : "share.on") });
    } catch {
      setNote({ tone: "error", text: t("share.failed") });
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
        onClick={() => void toggle()}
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
          owner={session.data?.user?.display_name}
          bio={agent.bio}
          card={on ? agent.card : loadCardDraft(agent.id)}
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
    </div>
  );
}
