import type { Lang, Strings } from "./i18n";
import { useSettingsStore } from "./settings-store";

export function minutesLabel(minutes: number | null | undefined, t: Strings): string {
  if (minutes === undefined || minutes === null) return "—";
  if (minutes <= 0) return t.arriving;
  return t.min(minutes);
}

/**
 * Upstream joins both languages in one string ("เคหะฯ  | Kheha"); keep the
 * half matching the UI language. Shared by the card, the station page and the
 * route sheet so a direction is never spelled two ways.
 */
export function directionLabel(direction: string, lang: Lang): string {
  const parts = direction.split("|");
  if (parts.length < 2) return direction.trim();
  return (lang === "th" ? parts[0] : parts[parts.length - 1]).trim();
}

const bangkokClocks: Record<Lang, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Bangkok" }),
  th: new Intl.DateTimeFormat("th-TH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }),
};

const forcedClocks = new Map<string, Intl.DateTimeFormat>();
/** A 12- or 24-hour clock regardless of the language's habit (cached: building a formatter is slow). */
function forcedClock(lang: Lang, hour12: boolean): Intl.DateTimeFormat {
  const key = `${lang}${hour12}`;
  let format = forcedClocks.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-US", {
      hour: hour12 ? "numeric" : "2-digit",
      minute: "2-digit",
      // h23, not hour12:false - the latter prints midnight as "24:07".
      hourCycle: hour12 ? "h12" : "h23",
      timeZone: "Asia/Bangkok",
    });
    forcedClocks.set(key, format);
  }
  return format;
}

/**
 * Format an hour/minute clock from the formatter's parts instead of its
 * locale pattern: newer ICU/Node builds append a Thai day-period suffix
 * ("17:05 น.") that the rest of the UI and tests do not expect, while the
 * numeric hour/minute and optional AM/PM are stable across engines.
 */
function formatClock(format: Intl.DateTimeFormat, date: Date): string {
  let hour = "";
  let minute = "";
  let dayPeriod = "";
  for (const part of format.formatToParts(date)) {
    if (part.type === "hour") hour = part.value;
    else if (part.type === "minute") minute = part.value;
    else if (part.type === "dayPeriod") dayPeriod = part.value;
  }
  if (!hour || !minute) return format.format(date);
  return dayPeriod ? `${hour}:${minute} ${dayPeriod}` : `${hour}:${minute}`;
}

/**
 * Wall-clock arrival time in Bangkok, computed from the payload's own
 * fetch timestamp plus the reported ETA - not from the client's clock,
 * so a cached read still shows the time that data actually implied.
 */
export function arrivalClockTime(
  fromIso: string,
  etaMinutes: number | null | undefined,
  lang: Lang,
): string | null {
  if (etaMinutes === undefined || etaMinutes === null || !Number.isFinite(etaMinutes)) return null;
  const from = parseUtc(fromIso);
  if (Number.isNaN(from)) return null;
  const clock = useSettingsStore.getState().settings.clock;
  const format = clock === "auto" ? bangkokClocks[lang] : forcedClock(lang, clock === "12h");
  return formatClock(format, new Date(from + etaMinutes * 60_000));
}

/**
 * A stored timestamp as a Bangkok wall clock - "paused since 14:05" needs a
 * time, not a relative age, or the reader cannot tell today from this morning.
 */
export function clockOf(iso: string, lang: Lang): string {
  const at = parseUtc(iso);
  if (Number.isNaN(at)) return "?";
  const clock = useSettingsStore.getState().settings.clock;
  const format = clock === "auto" ? bangkokClocks[lang] : forcedClock(lang, clock === "12h");
  return formatClock(format, new Date(at));
}

/**
 * The upstream is undocumented, so a train's ETA field can be missing or the
 * wrong type. Coerce what is usable and ignore the rest: a malformed ETA must
 * never blank the station card - a NaN that reaches Intl.DateTimeFormat
 * throws "Invalid time value", which takes the popup's whole React root down
 * with it (an empty card, no Start/Destination buttons).
 */
export function trainEtaMinutes(train: {
  eta_minutes?: unknown;
  eta_precise?: unknown;
}): number | null {
  for (const v of [train.eta_precise, train.eta_minutes]) {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "") {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function parseUtc(iso: string): number {
  return Date.parse(iso.endsWith("Z") ? iso : `${iso}Z`);
}

/**
 * How long past its predicted arrival a train keeps showing as "Arriving"
 * before it's treated as gone. Covers the time it sits at the platform, and
 * the fact that data is normally 20-45s old by the time it reaches a phone -
 * a train reported "0 min" is usually still at the platform then.
 */
const PLATFORM_GRACE_MS = 60_000;

/**
 * A train's live countdown against the current clock, rather than frozen at
 * the moment the payload was fetched - between polls a fixed "2 min" drifts
 * out of date. Uses `eta_precise` (fractional minutes) when present.
 * `minutes` never goes below 0 ("Arriving"); `departed` turns true once the
 * train is past PLATFORM_GRACE_MS beyond its predicted arrival. Null when
 * the time can't be computed.
 */
export function trainCountdown(
  fromIso: string,
  train: { eta_minutes?: number; eta_precise?: number },
  now: number,
): { minutes: number; departed: boolean } | null {
  const eta = trainEtaMinutes(train);
  if (eta === null) return null;
  const from = parseUtc(fromIso);
  if (Number.isNaN(from)) return null;
  const msLeft = from + eta * 60_000 - now;
  return { minutes: Math.max(0, Math.floor(msLeft / 60_000)), departed: msLeft < -PLATFORM_GRACE_MS };
}

/** "just now" / "40s ago" / "3 min ago" for the payload's own fetch time. */
export function updatedAgoLabel(fromIso: string, now: number, t: Strings): string {
  const from = parseUtc(fromIso);
  if (Number.isNaN(from)) return "";
  const seconds = Math.max(0, Math.round((now - from) / 1000));
  if (seconds < 10) return t.justNow;
  if (seconds < 60) return t.secondsAgo(seconds);
  return t.minutesAgo(Math.floor(seconds / 60));
}

/**
 * A platform's trains that haven't left yet per the live countdown, in order,
 * with minutes to go (null when upstream gave no ETA). The one rule for
 * "still coming" - the station card, route sheet and search all use it.
 */
export function upcomingTrains<T extends { eta_minutes?: number; eta_precise?: number }>(
  trains: T[],
  fromIso: string,
  now: number,
): { train: T; left: number | null }[] {
  return trains
    .map((train) => ({ train, countdown: trainCountdown(fromIso, train, now) }))
    .filter(({ countdown }) => !countdown?.departed)
    .map(({ train, countdown }) => ({ train, left: countdown?.minutes ?? null }));
}
