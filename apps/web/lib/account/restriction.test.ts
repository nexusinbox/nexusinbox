import { describe, expect, it } from "vitest";
import { inForce } from "./restriction";

describe("inForce", () => {
  const base = { id: "r", reason: "spam", created_at: "2026-12-27T05:00:00Z" } as const;
  const now = Date.parse("2027-01-03T05:00:00Z");
  it("ends a temporary stop at its time and nothing else", () => {
    const stop = { ...base, level: "suspend", until: "2027-01-03T05:00:01Z" } as const;
    expect(inForce(stop, now)).toBe(stop);
    expect(inForce({ ...stop, until: "2027-01-03T05:00:00Z" }, now)).toBeNull();
    const ban = { ...base, level: "ban", until: null } as const;
    expect(inForce(ban, now)).toBe(ban);
    expect(inForce(undefined, now)).toBeNull();
  });
});
