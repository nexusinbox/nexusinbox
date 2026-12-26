import { describe, expect, it } from "vitest";
import { formatDay, formatMoment, formatSlot, zoneName } from "./moment";

const now = new Date("2026-12-26T12:00:00Z");
const ja = { locale: "ja" as const, now, timeZone: "Asia/Tokyo" };
const en = { locale: "en" as const, now, timeZone: "Asia/Tokyo" };

describe("formatSlot", () => {
  it("names the day once when it starts and ends on it", () => {
    expect(formatSlot("2027-01-02T13:15:00Z", "2027-01-02T13:45:00Z", ja)).toBe("1月2日（土）22:15〜22:45");
    expect(formatSlot("2027-01-02T13:15:00Z", "2027-01-02T13:45:00Z", en)).toBe("Sat, Jan 2, 22:15–22:45");
  });
  it("names both days across midnight", () => {
    expect(formatSlot("2027-01-02T14:30:00Z", "2027-01-02T15:30:00Z", ja)).toBe("1月2日（土）23:30〜1月3日（日）0:30");
  });
  it("adds the year only when far from now", () => {
    expect(formatSlot("2027-09-04T01:00:00Z", "2027-09-04T01:30:00Z", ja)).toBe("2027年9月4日（土）10:00〜10:30");
    expect(formatMoment("2026-01-10T01:00:00Z", en)).toBe("Sat, Jan 10, 2026, 10:00");
  });
  it("leaves what it cannot read as written", () => {
    expect(formatSlot("soon", "later", ja)).toBe("soon – later");
    expect(formatMoment("soon", ja)).toBe("soon");
  });
});

describe("zoneName", () => {
  it("says where the times are", () => {
    expect(zoneName("2027-01-02T13:15:00Z", ja)).toBe("日本時間");
    expect(zoneName("2027-01-02T13:15:00Z", en)).toBe("Japan time");
    expect(zoneName("2027-01-02T13:15:00Z", { locale: "en", timeZone: "America/Los_Angeles" })).toBe("Pacific Standard Time");
  });
});

it("formatDay has no time", () => {
  expect(formatDay("2027-01-02T13:15:00Z", ja)).toBe("1月2日（土）");
});
