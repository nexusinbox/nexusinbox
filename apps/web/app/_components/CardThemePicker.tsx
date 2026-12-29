"use client";

import { CARD_THEMES, type CardTheme } from "../../lib/agents/card";
import { useTranslation } from "../../lib/i18n";

export function CardThemePicker({ value, onChange }: { value: CardTheme; onChange: (theme: CardTheme) => void }) {
  const { t } = useTranslation();
  return (
    <fieldset className="ic-themes">
      <legend>{t("idCard.design")}</legend>
      {CARD_THEMES.map((theme) => (
        <label key={theme}>
          <input type="radio" name="card-theme" checked={value === theme} onChange={() => onChange(theme)} />
          <span className={`ic-swatch ${theme}`} aria-hidden="true" />
          <span>
            {t(`idCard.theme.${theme}`)}
            <small>{t(`idCard.themeDesc.${theme}`)}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
