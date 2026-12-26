"use client";

import { useSyncExternalStore } from "react";
import { NAV_FOLDED_KEY } from "./columns";

const listeners = new Set<() => void>();
const read = () => document.documentElement.dataset.nav === "folded";

export function setNavFolded(folded: boolean): void {
  if (folded === read()) return;
  if (folded) document.documentElement.dataset.nav = "folded";
  else delete document.documentElement.dataset.nav;
  try {
    window.localStorage.setItem(NAV_FOLDED_KEY, folded ? "1" : "0");
  } catch {
    // Storage may be blocked: the choice then lasts until the page reloads.
  }
  listeners.forEach((notify) => notify());
}

export function useNavFolded(): boolean {
  return useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    read,
    () => false,
  );
}
