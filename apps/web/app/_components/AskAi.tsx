"use client";

import { useState, type ReactNode } from "react";
import { useTranslation } from "../../lib/i18n";

/**
 * A request to copy to the AI the person already uses (docs/54). Copying is
 * all it does: it never says that something was connected, read or sent.
 */
export function AskAi({
  text,
  label,
  primary = false,
  testId,
  beside,
}: {
  text: string;
  label: string;
  primary?: boolean;
  testId: string;
  /** Another button next to it. */
  beside?: ReactNode;
}) {
  const { t } = useTranslation();
  // Kept with its text, so another target or language starts over.
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  const shown = result?.text === text ? result : null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult({ text, ok: true });
    } catch {
      setResult({ text, ok: false });
      setOpen(true);
    }
  };
  return (
    <div className="ask-ai" data-testid={testId}>
      <div className="ask-ai-row">
        <button type="button" className={primary ? "btn primary" : "btn"} onClick={() => void copy()}>
          {label}
        </button>
        {beside}
      </div>
      <p className="ask-ai-note" role="status" data-ok={shown?.ok}>
        {shown ? t(shown.ok ? "aiRequest.copied" : "aiRequest.copyFailed") : ""}
      </p>
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{t("aiRequest.show")}</summary>
        <textarea className="sh-text" readOnly rows={8} value={text} aria-label={t("aiRequest.show")} onFocus={(event) => event.currentTarget.select()} />
      </details>
    </div>
  );
}
