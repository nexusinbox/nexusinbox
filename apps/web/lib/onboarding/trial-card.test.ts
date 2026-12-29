import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearTrialCard, keepTrialCard, readTrialCard, updateTrialCard } from "./trial-card";

const KEY = "nexusinbox.trial-card";
const NOW = 1_800_000_000_000;
const card = { label: "Luna", owner_name: "@hana", theme: "aurora" as const };
const kept = new Map<string, string>();

beforeEach(() => {
  kept.clear();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  });
});

describe("a card tried before signing in", () => {
  it("comes back within its time, as often as asked", () => {
    keepTrialCard(card, NOW);
    expect(readTrialCard(NOW + 30 * 60_000)).toEqual(card);
    expect(readTrialCard(NOW + 1)).toEqual(card);
    clearTrialCard();
    expect(readTrialCard(NOW + 1)).toBeNull();
  });

  it("is removed once its time is over, and says so once", () => {
    keepTrialCard(card, NOW);
    expect(readTrialCard(NOW + 30 * 60_000 + 1)).toBe("late");
    expect(kept.size).toBe(0);
    expect(readTrialCard(NOW)).toBeNull();
  });

  it("drops anything that is not such a card", () => {
    const good = { v: 1, at: NOW, ...card };
    for (const bad of [
      "{",
      "[]",
      "3",
      JSON.stringify({ ...good, v: 2 }),
      JSON.stringify({ ...good, at: NOW + 1000 }),
      JSON.stringify({ ...good, at: "x" }),
      JSON.stringify({ ...good, label: "  " }),
      JSON.stringify({ ...good, label: "a".repeat(65) }),
      JSON.stringify({ ...good, owner_name: "a\nb" }),
      JSON.stringify({ ...good, owner_name: 1 }),
      JSON.stringify({ ...good, theme: "gold" }),
    ]) {
      kept.set(KEY, bad);
      expect(readTrialCard(NOW), bad).toBeNull();
      expect(kept.size).toBe(0);
    }
  });

  it("follows later changes only when a copy is there, on its first clock", () => {
    updateTrialCard(card);
    expect(kept.size).toBe(0);
    keepTrialCard(card, NOW);
    updateTrialCard({ ...card, owner_name: "" });
    expect(readTrialCard(NOW + 30 * 60_000)).toEqual({ ...card, owner_name: "" });
    expect(readTrialCard(NOW + 30 * 60_000 + 1)).toBe("late");
    keepTrialCard(card, NOW);
    updateTrialCard({ label: "", owner_name: " ", theme: "cosmos" });
    expect(kept.size).toBe(0);
  });

  it("does not leave an older card behind when a change cannot be kept", () => {
    keepTrialCard(card, NOW);
    window.sessionStorage.setItem = () => {
      throw new Error("full");
    };
    updateTrialCard({ ...card, owner_name: "" });
    expect(kept.size).toBe(0);
  });

  it("does not stop signing in when the browser refuses storage", () => {
    const refuse = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("window", { sessionStorage: { getItem: refuse, setItem: refuse, removeItem: refuse } });
    keepTrialCard(card, NOW);
    expect(readTrialCard(NOW)).toBeNull();
  });
});
