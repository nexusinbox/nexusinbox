// The widths a person can drag, and whether the menu is folded. Both live
// in this browser only, as CSS variables and a data attribute on <html>:
// the boot script sets them before paint, so nothing jumps when a page
// opens, and dragging needs no React render. globals.css holds the
// defaults and keeps both sides of a handle readable.
//
// Not a "use client" module: the root layout (server) reads the script.

export type Column = {
  storageKey: string;
  cssVar: string;
  unit: "px" | "%";
  min: number;
  max: number;
};

export const COLUMNS = {
  nav: { storageKey: "nexusinbox.nav.width.v1", cssVar: "--nav-width", unit: "px", min: 200, max: 360 },
  home: { storageKey: "nexusinbox.home.map_width.v1", cssVar: "--home-map-width", unit: "%", min: 30, max: 75 },
  conversations: { storageKey: "nexusinbox.messages.list_width.v1", cssVar: "--dm-list-width", unit: "px", min: 280, max: 1200 },
  conversationsMap: { storageKey: "nexusinbox.messages.map_width.v1", cssVar: "--dm-map-width", unit: "%", min: 25, max: 75 },
  agents: { storageKey: "nexusinbox.settings_agents.thread_width.v1", cssVar: "--thread-width", unit: "px", min: 220, max: 1000 },
} as const satisfies Record<string, Column>;

export type ColumnName = keyof typeof COLUMNS;

export const NAV_FOLDED_KEY = "nexusinbox.nav.folded.v1";
/** Dragging the menu narrower than this folds it to icons. */
export const NAV_FOLD_AT = 150;

export function clampWidth(column: Column, value: number): number {
  return Math.round(Math.max(column.min, Math.min(column.max, value)) * 10) / 10;
}

/** Runs in <head> before paint. Anything stored that is not a number is ignored. */
export const COLUMNS_BOOT_SCRIPT = `(function(){try{var r=document.documentElement;${JSON.stringify(
  Object.values(COLUMNS),
)}.forEach(function(c){var v=parseFloat(localStorage.getItem(c.storageKey));if(isFinite(v))r.style.setProperty(c.cssVar,Math.max(c.min,Math.min(c.max,v))+c.unit);});if(localStorage.getItem(${JSON.stringify(
  NAV_FOLDED_KEY,
)})==="1")r.dataset.nav="folded";}catch(e){}})();`;
