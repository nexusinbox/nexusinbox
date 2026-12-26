"use client";

// 「いま、どう動くか」 (docs/49 stage 3): receive → reply to scheduling →
// draft → send, with who does each part.

import { agentFlow, type FlowPart } from "../../lib/agents/flow";
import { useTranslation } from "../../lib/i18n";

const ICONS: Record<FlowPart["step"], React.ReactNode> = {
  receive: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  reply: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4m8-4v4m-8 8 3 2 5-4" />
    </>
  ),
  draft: <path d="m4 20 1-5L16 4l4 4L9 19z" />,
  send: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
};

export function AgentFlow(props: Parameters<typeof agentFlow>[0]) {
  const { t } = useTranslation();
  return (
    <ol className="af-flow" data-testid="agent-flow">
      {agentFlow(props).map((p) => (
        <li key={p.step} data-step={p.step} data-tone={p.tone}>
          <span className="af-dot" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              {ICONS[p.step]}
            </svg>
          </span>
          <b>{t(`agentFlow.step.${p.step}`)}</b>
          <small>{t(`agentFlow.${p.text}`, p.vars)}</small>
        </li>
      ))}
    </ol>
  );
}
