"use client";

// After an agent is deleted: what is left on the computers it ran on, and
// how to remove it (docs/54_ask_and_cleanup_mock.html §5). The web cannot
// reach them, and the keys are moved to the trash by the person, never by
// a command from here.

import { cleanupCommand, MCP_CHECK_COMMAND, MCP_REMOVE_COMMAND } from "../../lib/agents/enroll-command";
import { checkedMcpUrl } from "../../lib/agents/ai-requests";
import type { Agent, AgentCredential } from "../../lib/api/types";
import { useTranslation } from "../../lib/i18n";
import { agentComputers } from "../../lib/onboarding/guide-computer";
import { CommandLine } from "./AgentSetup";

export type Leftover = { label: string; command: string; urls: string[] };

/** What a deleted agent leaves on computers, taken down before deleting it; null when nothing. */
export function leftoverOf(agent: Agent, credentials: AgentCredential[] | undefined): Leftover | null {
  const computers = agentComputers(credentials, agent.aid);
  const command = cleanupCommand(agent.aid);
  if (computers.length === 0 || !command) return null;
  const urls = computers.map((c) => checkedMcpUrl(c.cloud_url ?? null)).filter((url) => url !== null);
  return { label: agent.label, command, urls: [...new Set(urls)] };
}

export function ComputerCleanup({ leftover, onClose }: { leftover: Leftover; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="panel computer-cleanup" data-testid="computer-cleanup">
      <p className="first-run-checked" role="status">
        {t("cleanup.deleted", { agent: leftover.label })}
      </p>
      <h2>{t("cleanup.title")}</h2>
      <p className="item-sub">{t("cleanup.desc")}</p>
      <ol className="connect-steps">
        <li>
          <p className="connect-step-title">{t("cleanup.stopTitle")}</p>
          <p className="item-sub">{t("cleanup.stopDesc")}</p>
          <CommandLine command={leftover.command} testId="cleanup-stop" />
          <p className="item-sub">{t("cleanup.stopLinux")}</p>
        </li>
        <li>
          <p className="connect-step-title">{t("cleanup.keysTitle")}</p>
          <p className="item-sub">{t("cleanup.keysDesc")}</p>
        </li>
        {leftover.urls.length > 0 ? (
          <li>
            <p className="connect-step-title">{t("cleanup.aiTitle")}</p>
            <p className="item-sub">{t("cleanup.aiDesc")}</p>
            {leftover.urls.map((url) => (
              <p key={url} className="item-sub computer-cleanup-url">
                {t("cleanup.aiUrl", { url })}
              </p>
            ))}
            <CommandLine command={MCP_CHECK_COMMAND} testId="cleanup-mcp-check" />
            <CommandLine command={MCP_REMOVE_COMMAND} testId="cleanup-mcp-remove" />
          </li>
        ) : null}
      </ol>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
        <button type="button" className="btn" onClick={onClose}>
          {t("askMyAi.close")}
        </button>
      </div>
    </section>
  );
}
