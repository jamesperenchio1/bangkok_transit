import { ageMs, PAUSED_AFTER_MS, type Arrivals } from "./bts";
import { arrivalClockTime, trainEtaMinutes, upcomingTrains } from "./format-eta";
import { bangkokMinutes, clockLabel, clockMinutes, getService, minutesUntilLast, serviceStatus, type ServiceStatus } from "./service-hours";
import type { Lang } from "./i18n";
import type { LineKey } from "@/data/stations";

/**
 * One reading, turned into what a rider should read - shared by the station
 * card and the station page so the two can never disagree about whether
 * service is running, which trains are coming, or how old they are.
 *
 * The rule that matters: the upstream API reports `service_active: true` all
 * night and returns the *first trains of the next service day* with ETAs of
 * 90+ minutes. Rendered naively that is a card counting down 100 minutes at
 * 3am while the same page prints "First train 05:15". So when the timetable
 * says the line is not running and the next train is well beyond the
 * horizon, the countdowns are replaced by the service-hours message.
 */
export const TRUST_LIVE_WITHIN_MIN = 20;

export interface ViewTrain {
  key: string;
  /** Minutes to go (null when the ETA was unusable). */
  left: number | null;
  /** Bangkok wall clock the reading implies, already formatted. */
  clock: string | null;
  /** The upstream's own bilingual terminus string, untouched. */
  destination: string | null;
}

export interface ViewPlatform {
  platform: string;
  direction: string;
  lineColor: string | undefined;
  /** Older reading these trains come from, when the platform was carried over. */
  carriedFrom: string | null;
  trains: ViewTrain[];
}

/** A direction whose first train is worth naming while service is off. */
export interface ServiceDirection {
  platform: string;
  direction: string;
  lineColor: string | undefined;
  firstClock: string | null;
}

export type ArrivalsView =
  | { kind: "pending"; reason: "checking" | "offline" | "down" | "unavailable" }
  | { kind: "notRunning"; next: string; updatedAt: string }
  | {
      kind: "outsideService";
      status: Exclude<ServiceStatus, "running">;
      /** First train as a clock string, from the reading when it says so. */
      first: string;
      directions: ServiceDirection[];
      updatedAt: string;
      live: boolean;
    }
  | {
      kind: "arrivals";
      platforms: ViewPlatform[];
      /** Set when every platform shares one carried-over age; else see each platform. */
      carriedFrom: string | null;
      mixedCarriedFrom: boolean;
      /** Set when upstream says last trains are near: the earliest of them. */
      nearEnd: string | null;
      updatedAt: string;
      live: boolean;
    }
  | { kind: "noArrivals"; live: boolean; updatedAt: string }
  /**
   * The reading is too old for its countdowns to mean anything, but the feed
   * is not "unavailable" - we know when it last spoke. Shown with the
   * timetable underneath, so the card still answers "when is the next train".
   */
  | { kind: "paused"; since: string; updatedAt: string };

export interface ArrivalsInput {
  data: Arrivals | null;
  /** The station's lines, for the timetable check (a station can serve several). */
  lines: (LineKey | null | undefined)[];
  now: number;
  lang: Lang;
  /** Trains per direction. */
  count: number;
  settled: boolean;
  offline: boolean;
  upstreamDown: boolean;
  live: boolean;
}

export interface StationPhase {
  status: ServiceStatus;
  line: LineKey | null;
  /** The timetable's first-train clock for that line ("05:15"), when known. */
  first: string | null;
}

/**
 * Whether *any* line at this station is running, and if none are, which one
 * resumes soonest (that is the one whose first train the rider needs).
 * Unknown lines never block live data: absent a timetable, upstream wins.
 */
export function stationServicePhase(lines: (LineKey | null | undefined)[], now: number): StationPhase {
  const known = lines
    .filter((line): line is LineKey => Boolean(line))
    .map((line) => ({ line, service: getService(line), status: serviceStatus(line, now) }))
    .filter((entry): entry is { line: LineKey; service: NonNullable<ReturnType<typeof getService>>; status: ServiceStatus } =>
      entry.service !== null && entry.status !== null,
    );
  if (known.length === 0) return { status: "running", line: null, first: null };
  const running = known.find((entry) => entry.status === "running");
  if (running) return { status: "running", line: running.line, first: running.service.first };

  // None running: the line whose first train comes round soonest speaks for
  // the station (at Krung Thep Aphiwat, SRT Dark Red starts before Light Red).
  const minutes = bangkokMinutes(now);
  const soonest = known
    .map((entry) => {
      const first = clockMinutes(entry.service.first);
      const wait = first === null ? Number.POSITIVE_INFINITY : (first - minutes + 1440) % 1440;
      return { ...entry, wait };
    })
    .sort((a, b) => a.wait - b.wait)[0];
  return { status: soonest.status, line: soonest.line, first: soonest.service.first };
}

/**
 * Clock time of the next "last departure" among the station's lines, for the
 * "last trains soon" note. Upstream only flags `near_end_of_service`; the
 * timetable says which line and when, so the note can name a time instead of
 * a vague warning.
 */
function lastTrainClock(lines: (LineKey | null | undefined)[], now: number, lang: Lang): string | null {
  let best: { until: number; clock: string } | null = null;
  for (const line of lines) {
    const until = minutesUntilLast(line, now);
    const service = getService(line);
    if (until === null || until < 0 || !service) continue;
    if (!best || until < best.until) best = { until, clock: clockLabel(service.last, lang) };
  }
  return best?.clock ?? null;
}

export function arrivalView({ data, lines, now, lang, count, settled, offline, upstreamDown, live }: ArrivalsInput): ArrivalsView {
  if (!data) {
    return { kind: "pending", reason: !settled ? "checking" : offline ? "offline" : upstreamDown ? "down" : "unavailable" };
  }

  // Upstream's next_service string already includes its own leading "~"
  // (e.g. "~05:30") - strip it before our own label adds one back.
  if (!data.service_active) {
    return { kind: "notRunning", next: data.next_service?.replace(/^~\s*/, "") ?? "?", updatedAt: data.timestamp };
  }

  const readings = (data.platforms ?? []).map((platform) => ({
    platform,
    upcoming: upcomingTrains(platform.trains, data.timestamp, now),
  }));
  const shown = readings
    .map(({ platform, upcoming }) => ({ platform, upcoming: upcoming.slice(0, count) }))
    .filter(({ upcoming }) => upcoming.length > 0);

  const phase = stationServicePhase(lines, now);
  const soonest = readings
    .flatMap(({ upcoming }) => upcoming.map(({ left }) => left))
    .filter((left): left is number => left !== null)
    .reduce<number | null>((min, left) => (min === null || left < min ? left : min), null);

  // A reading older than an hour no longer has a train left to count down,
  // but it still says the service is running: report the feed as paused at
  // the time it last spoke rather than as "no trains right now". Overnight
  // the timetable branch below answers first (the service really has ended).
  if (phase.status === "running" && ageMs(data.timestamp, now) >= PAUSED_AFTER_MS) {
    return { kind: "paused", since: data.timestamp, updatedAt: data.timestamp };
  }

  // A live train due within the horizon beats the timetable (services do run
  // late, and the timetable is a daily summary, not a guarantee). Beyond it,
  // the timetable is the better answer - that is the 3am case.
  const beyondTimetable = soonest !== null && soonest > TRUST_LIVE_WITHIN_MIN;
  if (phase.status !== "running" && phase.first !== null && (shown.length === 0 || beyondTimetable)) {
    return {
      kind: "outsideService",
      status: phase.status,
      first: outsideServiceFirst(data, readings, phase, lang),
      directions: (data.platforms ?? []).map((platform) => {
        const upcoming = upcomingTrains(platform.trains, data.timestamp, now);
        return {
          platform: platform.platform,
          direction: platform.direction,
          lineColor: platform.line_color,
          firstClock: upcoming.length > 0 ? arrivalClockTime(data.timestamp, trainEtaMinutes(upcoming[0].train), lang) : null,
        };
      }),
      updatedAt: data.timestamp,
      live,
    };
  }

  if (shown.length === 0) return { kind: "noArrivals", live, updatedAt: data.timestamp };

  const platforms: ViewPlatform[] = shown.map(({ platform, upcoming }) => ({
    platform: platform.platform,
    direction: platform.direction,
    lineColor: platform.line_color,
    carriedFrom: platform.carried_from ?? null,
    trains: upcoming.map(({ train, left }, i) => ({
      key: `${train.train_no}-${i}`,
      left,
      clock: arrivalClockTime(data.timestamp, trainEtaMinutes(train), lang),
      destination: train.destination ?? null,
    })),
  }));

  const carried = new Set(platforms.map((platform) => platform.carriedFrom).filter((value): value is string => Boolean(value)));
  return {
    kind: "arrivals",
    platforms,
    carriedFrom: carried.size === 1 ? [...carried][0] : null,
    mixedCarriedFrom: carried.size > 1,
    nearEnd: data.near_end_of_service ? lastTrainClock(lines, now, lang) : null,
    updatedAt: data.timestamp,
    live,
  };
}

/**
 * The first train to quote while service is off. Prefer what the reading
 * itself shows (5:01 at this station), so the message cannot contradict the
 * times printed beside it; fall back to the timetable's departure (05:15 from
 * the terminus) when the reading lists nothing useful.
 */
function outsideServiceFirst(
  data: Arrivals,
  readings: { platform: Arrivals["platforms"][number]; upcoming: { train: { eta_minutes?: number; eta_precise?: number } }[] }[],
  phase: StationPhase,
  lang: Lang,
): string {
  const etas = readings
    .flatMap(({ upcoming }) => upcoming.map(({ train }) => trainEtaMinutes(train)))
    .filter((eta): eta is number => eta !== null);
  if (etas.length > 0) {
    const clock = arrivalClockTime(data.timestamp, Math.min(...etas), lang);
    if (clock) return clock;
  }
  return phase.first ? clockLabel(phase.first, lang) : "?";
}
