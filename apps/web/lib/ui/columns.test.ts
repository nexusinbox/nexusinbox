import { beforeEach, describe, expect, it } from "vitest";
import { clampWidth, COLUMNS, COLUMNS_BOOT_SCRIPT, NAV_FOLDED_KEY } from "./columns";

// Just enough of a page for the script that runs in <head>.
let stored: Map<string, string>;
let vars: Map<string, string>;
let dataset: Record<string, string>;
const boot = () =>
  new Function("document", "localStorage", COLUMNS_BOOT_SCRIPT)(
    { documentElement: { dataset, style: { setProperty: (k: string, v: string) => vars.set(k, v) } } },
    { getItem: (k: string) => stored.get(k) ?? null },
  );

describe("column widths", () => {
  beforeEach(() => {
    stored = new Map();
    vars = new Map();
    dataset = {};
  });

  it("changes nothing for someone who never dragged", () => {
    boot();
    expect(vars.size).toBe(0);
    expect(dataset.nav).toBeUndefined();
  });

  it("restores saved widths inside their limits, and the folded menu", () => {
    stored.set(COLUMNS.nav.storageKey, "9999");
    stored.set(COLUMNS.home.storageKey, "42.5");
    stored.set(NAV_FOLDED_KEY, "1");
    boot();
    expect(vars.get("--nav-width")).toBe("360px");
    expect(vars.get("--home-map-width")).toBe("42.5%");
    expect(dataset.nav).toBe("folded");
  });

  it("ignores stored text that is not a number", () => {
    stored.set(COLUMNS.nav.storageKey, "url(x)");
    boot();
    expect(vars.size).toBe(0);
  });

  it("clamps to the column's limits", () => {
    expect(clampWidth(COLUMNS.conversations, 10)).toBe(280);
    expect(clampWidth(COLUMNS.home, 50.04)).toBe(50);
  });
});
