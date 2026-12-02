"use client";

import type { AutoReplyPreset } from "../../lib/agents/auto-reply-presets";
import { useTranslation } from "../../lib/i18n";

/**
 * When a preset's automatic replies actually run. Who it covers and what it
 * does are in the preset's own description, so this adds only the limits.
 */
export function AutoReplyScope({ preset }: { preset: AutoReplyPreset }) {
  const { t } = useTranslation();
  if (preset === "manual") return null;
  return (
    <div className="item-sub" data-testid="auto-reply-scope" style={{ marginTop: 6 }}>
      <p style={{ margin: 0 }}>{t("agentExperience.scopeLimit")}</p>
      <p style={{ margin: "2px 0 0" }}>{t("agentExperience.cloudSeparate")}</p>
    </div>
  );
}
