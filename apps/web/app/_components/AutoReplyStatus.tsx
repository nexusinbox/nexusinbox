"use client";

// 「自動返信」 in the conversations header (docs/49, mock
// docs/quiet_screens_mock.html): a small status, opening to each agent.
// The replies themselves are run by InboxAgentBar.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { autoReplyState, autoReplySummary, type AutoReplyState } from "../../lib/agents/auto-reply-state";
import { useAgentCredentialsQuery } from "../../lib/api/hooks";
import type { Agent } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { useNow } from "./AgentStatusCard";
import { useBrowserDevices } from "./InboxAgentBar";

const TONE: Record<AutoReplyState["kind"], "on" | "warn" | "off"> = {
  here: "on",
  computer: "on",
  stopped: "warn",
  elsewhere: "off",
  unknown: "off",
  off: "off",
};

export function AutoReplyStatus({ agents }: { agents: Agent[] }) {
  const { t } = useTranslation();
  const inBrowser = useBrowserDevices(agents);
  const credentialsQuery = useAgentCredentialsQuery({ refetchInterval: 30_000 });
  const now = useNow(15_000);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const credentials = credentialsQuery.isError ? null : (credentialsQuery.data?.credentials ?? null);
  const rows = agents.map((agent) => ({ agent, state: autoReplyState(agent, { inBrowser, credentials, now }) }));
  const summary = autoReplySummary(rows.map((r) => r.state));
  if (!summary) return null;

  return (
    <div className="ar-status" ref={boxRef}>
      <button
        ref={buttonRef}
        type="button"
        className="ar-pill"
        aria-expanded={open}
        aria-controls="ar-menu"
        onClick={() => setOpen((v) => !v)}
        data-testid="auto-reply-status"
      >
        <i className="ar-dot" data-tone={summary === "on" ? "on" : summary === "stopped" ? "warn" : "off"} />
        {t(`autoReplyStatus.${summary}`)}
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className="ar-menu" id="ar-menu" data-testid="auto-reply-menu">
          <ul>
            {rows.map(({ agent, state }) => (
              <li key={agent.did}>
                <i className="ar-dot" data-tone={TONE[state.kind]} />
                <span>{agent.label}</span>
                <small>
                  {"name" in state && state.name ? state.name : t(`autoReplyStatus.where.${state.kind}`)}
                </small>
              </li>
            ))}
          </ul>
          {rows.some((r) => r.state.kind === "here") ? <p>{t("autoReplyStatus.hereNote")}</p> : null}
          {rows.some((r) => r.state.kind === "stopped") ? <p>{t("autoReplyStatus.stoppedNote")}</p> : null}
          <Link href="/settings/agents">{t("autoReplyStatus.settings")}</Link>
        </div>
      ) : null}
    </div>
  );
}
