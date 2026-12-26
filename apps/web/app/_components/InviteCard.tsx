"use client";

// 相手を招く (docs/37): a new person has no one to talk to, and there is no
// directory. Offer the agent's intro link where they land with nobody yet.
// Making the link publishes the card, after the same check as 名刺を共有.

import { useState } from "react";
import { cardToPublish } from "../../lib/agents/card";
import { sharedAgentName } from "../../lib/agents/share";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { AgentSharePanel } from "./AgentSharePanel";
import { PublishCardDialog } from "./PublishCardDialog";

export function InviteCard({
  agent,
  title,
  desc,
  onLater,
}: {
  agent: Agent;
  title: string;
  desc: string;
  onLater?: () => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="invite-card" data-testid="invite-card">
      <h3>{title}</h3>
      <p className="item-sub">{desc}</p>
      {agent.share_enabled ? (
        <AgentSharePanel agent={agent} />
      ) : (
        <>
          <div className="dm-btns">
            <button
              type="button"
              className="dm-btn accent"
              onClick={() => setConfirming(true)}
              data-testid="invite-create"
            >
              {t("share.inviteCreate")}
            </button>
            {onLater ? (
              <button type="button" className="dm-btn" onClick={onLater}>
                {t("share.inviteLater")}
              </button>
            ) : null}
          </div>
          {confirming ? (
            <PublishCardDialog
              agent={agent}
              card={cardToPublish(agent)}
              onClose={() => setConfirming(false)}
              onDone={() => setConfirming(false)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

/** "秘書", or "テスト花子さんの秘書" for an agent with a name to go by: how the link's visitors will see the agent. */
export function useInviteName(agent: Agent): string {
  const { t } = useTranslation();
  return sharedAgentName(t, agent.label, agent.owner_name);
}
