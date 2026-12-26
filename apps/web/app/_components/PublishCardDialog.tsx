"use client";

// The one way a card becomes public (docs/50): whichever screen asks, the
// person sees the card exactly as visitors will and says it is fine. The
// same request then carries the card and turns sharing on.

import { useEffect, useRef, useState } from "react";
import { privateHints, saveCardDraft, type AgentCard } from "../../lib/agents/card";
import { conversationName } from "../../lib/agents/share";
import { useAuthSessionQuery, useUpdateAgentMutation } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { useStopped } from "../../lib/account/restriction";
import { ContactCard } from "./ContactCard";

export function PublishCardDialog({
  agent,
  card,
  changes = {},
  onClose,
  onDone,
}: {
  agent: Agent;
  card: AgentCard;
  /** New names and one-line text to save with it. */
  changes?: { label?: string; owner_name?: string; bio?: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const session = useAuthSessionQuery();
  const updateAgent = useUpdateAgentMutation();
  const stopped = useStopped();
  const dialog = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const name = session.data?.user?.display_name;
  const label = changes.label ?? agent.label;
  const bio = changes.bio ?? agent.bio ?? "";
  const person = changes.owner_name ?? agent.owner_name ?? "";
  const hints = privateHints(card, [label, bio], name, person);

  const publish = async () => {
    setFailed(false);
    try {
      const result = await updateAgent.mutateAsync({ id: agent.id, body: { ...changes, share_enabled: true, card } });
      // An API that does not know cards yet ignores them.
      if (!result.card) throw new Error("the card was not stored");
      saveCardDraft(agent.id, null);
      onDone();
    } catch {
      setFailed(true);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="ic-dialog"
      aria-labelledby="publish-card-title"
      data-testid="publish-card"
      onCancel={(event) => {
        event.preventDefault();
        if (!updateAgent.isPending) onClose();
      }}
    >
      <h2 id="publish-card-title">{t("idCard.confirmTitle")}</h2>
      <p>{t("idCard.confirmDesc")}</p>
      <ContactCard preview label={label} bio={bio} person={person} card={card} />
      {hints.length ? (
        <ul className="ic-hints" data-testid="publish-card-hints">
          {hints.map((hint) => (
            <li key={hint}>{t(`idCard.hint.${hint}`)}</li>
          ))}
        </ul>
      ) : null}
      <p className="ic-shown" data-testid="publish-card-shown-name">
        {t("idCard.confirmShownName", { name: conversationName(t, label, person) })}
      </p>
      <label className="ic-check">
        <input type="checkbox" checked={checked} onChange={(event) => setChecked(event.target.checked)} />
        {t("idCard.confirmCheck")}
      </label>
      {stopped ? <p className="sh-note error">{t("restriction.noPublish")}</p> : null}
      {failed ? (
        <p className="sh-note error" role="alert">
          {t("idCard.publishFailed")}
        </p>
      ) : null}
      <div className="dm-btns">
        <button type="button" className="dm-btn" onClick={onClose} disabled={updateAgent.isPending}>
          {t("idCard.confirmBack")}
        </button>
        <button type="button" className="dm-btn accent" onClick={() => void publish()} disabled={!checked || updateAgent.isPending || stopped !== null}>
          {t("idCard.confirmPublish")}
        </button>
      </div>
    </dialog>
  );
}
