/**
 * Arrival types, validation and freshness rules shared by the poller and the
 * browser. The upstream call itself lives in ./bts-tta (server-only: it holds
 * the encryption the official BTS endpoint requires), and only the shared
 * poller (cloudflare/poller) ever calls it — it publishes one document for
 * everybody.
 *
 * Coverage is BTS Sukhumvit + Silom only; other lines have no live feed.
 * `timestamp` is UTC. A naive time (no `Z`) is UTC — parse it that way or
 * every countdown will be off by 7 hours (Asia/Bangkok).
 */

/**
 * Arrivals younger than this are "live". Older ones are still shown - a
 * slightly old time, counted down against the clock, beats an empty card -
 * just with their age flagged ("Updated 3 min ago"). Comfortably above the
 * normal worst-case age (20s shared poll + 10s CDN + 15s client poll), so it
 * only trips when updates have genuinely stalled.
 *
 * There is no batch endpoint on the upstream API - confirmed by probing
 * `/arrivals/all`, comma-separated codes, `/arrivals/batch`, and multi-segment
 * paths, all of which 400/404 - hence our own single shared poll of every
 * station (cloudflare/poller).
 */
export const FRESH_FOR_MS = 90_000;

/**
 * Past this age the countdowns have run out and re-timing them would invent
 * trains that are not there, so the card stops counting and says the feed
 * paused at that time instead. Between the cadence and this, old readings
 * still count down (they are simply marked last-known).
 */
export const PAUSED_AFTER_MS = 60 * 60_000;

/**
 * How old a reading may be before it is "last known", given the poller's own
 * cadence. The poller publishes how often any one station is refreshed
 * (`poll.everyMs`), and that is the only honest threshold: one interval plus
 * a minute of slack. It has to follow the poller in both directions - the
 * overnight cadence of 5 minutes (nothing is running) and the deliberately
 * slow day cadence since the calls go through a relay. With no report at all,
 * fall back to FRESH_FOR_MS.
 */
export function freshFor(poll?: { quiet?: boolean; everyMs?: number } | null): number {
  // Until `everyMs` was published per station, overnight was the only case
  // where the cadence differed from the alarm; keep that assumption as the
  // fallback so an old cached document still reads correctly.
  const assumed = poll?.quiet ? 5 * 60_000 : 0;
  const cadence = poll?.everyMs && poll.everyMs > 0 ? poll.everyMs : assumed;
  // Never past the point where countdowns stop and the card says "paused" -
  // a window longer than that would call a reading live and paused at once.
  return Math.min(PAUSED_AFTER_MS, Math.max(FRESH_FOR_MS, cadence + 60_000));
}

/**
 * Past this age an entry is dropped everywhere (server snapshot, client
 * store, render). Long on purpose: a reading from this morning is still the
 * best thing we know about a station, and "we have nothing" is the one answer
 * the app must not give while it could give something. Nothing is counted
 * down past PAUSED_AFTER_MS (those ETAs are simply gone); the card says the
 * feed paused, and the published timetable answers the rest.
 */
export const MAX_SHOW_AGE_MS = 6 * 60 * 60_000;

export interface ArrivalTrain {
  train_no: string;
  destination: string;
  destination_key: string;
  /** Minutes until arrival, as reported upstream. */
  eta_minutes?: number;
  eta_precise?: number;
  status: string;
}

export interface ArrivalPlatform {
  platform: string;
  line_color: string;
  line_id: number;
  /** Both languages joined in one string, e.g. "เคหะฯ  | Kheha". */
  direction: string;
  /** Terminus station code for this platform's direction. */
  direction_key: string;
  trains: ArrivalTrain[];
  /**
   * Display-only, added by us (never by upstream): set when these trains were
   * carried over from an older reading because the newest one listed none for
   * this direction. ISO timestamp of the reading they really come from.
   */
  carried_from?: string;
}

export interface Arrivals {
  station: {
    code: string;
    name_en: string;
    name_th: string;
    line_color: string;
  };
  platforms: ArrivalPlatform[];
  near_end_of_service: boolean;
  service_active: boolean;
  next_service: string;
  server_time: string;
  timestamp: string;
}

export function ageMs(timestampIso: string, now = Date.now()): number {
  const dataAt = Date.parse(timestampIso.endsWith("Z") ? timestampIso : timestampIso + "Z");
  return Number.isNaN(dataAt) ? Infinity : now - dataAt;
}

export function isFresh(
  timestampIso: string,
  now = Date.now(),
  poll?: { quiet?: boolean; everyMs?: number } | null,
): boolean {
  return ageMs(timestampIso, now) < freshFor(poll);
}

/** Recent enough to show at all (see MAX_SHOW_AGE_MS), live or not. */
export function isShowable(timestampIso: string, now = Date.now()): boolean {
  return ageMs(timestampIso, now) < MAX_SHOW_AGE_MS;
}

/**
 * Past these, a field is malformed/hostile rather than merely unusual - a
 * real BTS platform has a handful of trains, not hundreds, and station/
 * destination names are short. Bounding sizes here, not just shapes, keeps
 * a misbehaving upstream from inflating the shared document every client
 * downloads.
 */
const MAX_PLATFORMS = 10;
const MAX_TRAINS_PER_PLATFORM = 20;
const MAX_STRING_LENGTH = 200;

function isBoundedString(v: unknown): v is string {
  return typeof v === "string" && v.length <= MAX_STRING_LENGTH;
}

/**
 * The upstream is undocumented and, for stations outside its real coverage
 * (e.g. the northern Sukhumvit extension), can return HTTP 200 with a body
 * that's missing `platforms` entirely rather than an error status. Treat
 * that shape (and anything exceeding the size bounds above) as a failure
 * too, so that station is simply left out of the snapshot instead of being
 * forwarded to the client as if it were valid data.
 */
export function isValidArrivals(data: unknown): data is Arrivals {
  if (!data || typeof data !== "object") return false;
  const d = data as Partial<Arrivals>;
  if (!Array.isArray(d.platforms) || d.platforms.length > MAX_PLATFORMS) return false;
  if (!isBoundedString(d.station?.code) || !isBoundedString(d.timestamp)) return false;
  return d.platforms.every(
    (p) =>
      p &&
      typeof p === "object" &&
      Array.isArray(p.trains) &&
      p.trains.length <= MAX_TRAINS_PER_PLATFORM &&
      isBoundedString(p.direction) &&
      (p.carried_from === undefined || isBoundedString(p.carried_from)) &&
      p.trains.every((t) => t && typeof t === "object" && isBoundedString(t.destination)),
  );
}

/**
 * An AbortSignal that fires after `ms`, plus a way to cancel the timer once
 * the work is done. Unlike AbortSignal.timeout(), the timer doesn't outlive
 * the work - in a Durable Object a pending timer keeps the object busy (and
 * billed) long after the poll that set it has finished.
 */
export function deadlineAfter(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("deadline passed", "TimeoutError")), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

