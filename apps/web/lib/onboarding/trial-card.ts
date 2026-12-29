// A card tried on the sign-in page (docs/55). It lives in that page; only on
// the way through the World ID check is it kept in this tab, for a while.
// Nobody owns it: it is used only when the person says so, for their first
// agent, and is never sent anywhere before that.

import { useEffect, useRef, useState } from "react";
import { CARD_THEMES, type CardTheme } from "../agents/card";

export type TrialCard = { label: string; owner_name: string; theme: CardTheme };

export const EMPTY_TRIAL: TrialCard = { label: "", owner_name: "", theme: "cosmos" };
export const AGENT_NAME_MAX = 64;
export const OWNER_NAME_MAX = 40;

const KEY = "nexusinbox.trial-card";
const KEEP_MS = 30 * 60_000;

export function keepTrialCard(card: TrialCard, now = Date.now()): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ v: 1, at: now, ...card }));
  } catch {
    // Signing in goes on without the card, and without an older one.
    clearTrialCard();
  }
}

/** Keeps a copy that is already there the same as the card on screen, on its first clock. An emptied card is removed. */
export function updateTrialCard(card: TrialCard): void {
  let at: unknown;
  try {
    at = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null")?.at;
  } catch {
    at = undefined;
  }
  if (typeof at !== "number") return;
  if (card.label.trim() || card.owner_name.trim()) keepTrialCard(card, at);
  else clearTrialCard();
}

export function clearTrialCard(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}

const name = (value: unknown, max: number): string | null =>
  typeof value === "string" && Array.from(value).length <= max && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;

/** The kept card, "late" when its time is over, or null. Anything but a card still in time is removed. */
export function readTrialCard(now = Date.now()): TrialCard | "late" | null {
  let raw: Record<string, unknown> | null;
  try {
    raw = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null");
  } catch {
    raw = null;
  }
  const label = name(raw?.label, AGENT_NAME_MAX);
  const owner_name = name(raw?.owner_name, OWNER_NAME_MAX);
  const theme = CARD_THEMES.find((one) => one === raw?.theme);
  const age = typeof raw?.at === "number" ? now - raw.at : NaN;
  if (raw?.v !== 1 || !label?.trim() || owner_name === null || !theme || !(age >= 0)) {
    clearTrialCard();
    return null;
  }
  if (age > KEEP_MS) {
    clearTrialCard();
    return "late";
  }
  return { label, owner_name, theme };
}

/** Looked up once, after the first render: undefined until then. */
export function useTrialCard(): TrialCard | "late" | null | undefined {
  const found = useRef<TrialCard | "late" | null | undefined>(undefined);
  const [card, setCard] = useState(found.current);
  useEffect(() => {
    if (found.current === undefined) found.current = readTrialCard();
    setCard(found.current);
  }, []);
  return card;
}
