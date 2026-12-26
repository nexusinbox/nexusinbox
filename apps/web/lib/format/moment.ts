// Dates and times as people write them (docs/49): "1月2日（土）22:15〜22:45"
// with "日本時間" beside it. They follow the app's language, not the
// browser's, and are in the browser's time zone.

import type { Locale } from "../i18n";

type Options = { locale: Locale; now?: Date; timeZone?: string };

/** Beyond this, the month and day alone could be taken for another year's. */
const YEAR_NEEDED_MS = 183 * 86_400_000;

function parts(date: Date, { locale, timeZone }: Options) {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-US", {
    timeZone,
    year: "numeric",
    month: locale === "ja" ? "numeric" : "short",
    day: "numeric",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date)) {
    out[p.type] = p.value;
  }
  return { ...out, hour: String(Number(out.hour)) } as Record<
    "year" | "month" | "day" | "weekday" | "hour" | "minute",
    string
  >;
}

function dayText(date: Date, options: Options, forceYear = false): string {
  const p = parts(date, options);
  const now = options.now ?? new Date();
  const year = forceYear || Math.abs(date.getTime() - now.getTime()) > YEAR_NEEDED_MS;
  return options.locale === "ja"
    ? `${year ? `${p.year}年` : ""}${p.month}月${p.day}日（${p.weekday}）`
    : `${p.weekday}, ${p.month} ${p.day}${year ? `, ${p.year}` : ""}`;
}

function timeText(date: Date, options: Options): string {
  const p = parts(date, options);
  return `${p.hour}:${p.minute}`;
}

const valid = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};
const joiner = (locale: Locale) => (locale === "ja" ? "" : ", ");

/** "1月2日（土）" / "Sat, Jan 2" */
export function formatDay(iso: string, options: Options): string {
  const date = valid(iso);
  return date ? dayText(date, options) : iso;
}

/** "1月2日（土）22:15" / "Sat, Jan 2, 22:15" */
export function formatMoment(iso: string, options: Options): string {
  const date = valid(iso);
  return date ? dayText(date, options) + joiner(options.locale) + timeText(date, options) : iso;
}

/** "1月2日（土）22:15〜22:45"; the day again when it ends on another one. */
export function formatSlot(start: string, end: string, options: Options): string {
  const from = valid(start);
  const to = valid(end);
  if (!from || !to) return `${start} – ${end}`;
  const dash = options.locale === "ja" ? "〜" : "–";
  const a = parts(from, options);
  const b = parts(to, options);
  const head = formatMoment(start, options) + dash;
  if (a.year === b.year && a.month === b.month && a.day === b.day) return head + timeText(to, options);
  return head + dayText(to, options) + joiner(options.locale) + timeText(to, options);
}

/** The zone the times are in: "日本時間", "Japan time", "Pacific Time". */
export function zoneName(iso: string, { locale, timeZone }: Options): string {
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (zone === "Asia/Tokyo") return locale === "ja" ? "日本時間" : "Japan time";
  const date = valid(iso);
  if (!date) return "";
  return (
    new Intl.DateTimeFormat(locale === "ja" ? "ja-JP" : "en-US", { timeZone: zone, timeZoneName: "long" })
      .formatToParts(date)
      .find((p) => p.type === "timeZoneName")?.value ?? zone
  );
}
