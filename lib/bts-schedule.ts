/**
 * The published timetable, for when the live feed has nothing to say.
 *
 * Live arrivals are the app's own reading of the upstream; when that feed is
 * down or between trains, a card would otherwise be blank. BTS publishes its
 * service frequency and first/last trains per station as a separate, plain
 * (unencrypted) API on the same host - so a dead realtime feed can still
 * answer honestly: "every 6 min" inside a service band, "first 05:27 · last
 * 00:04" outside one. That is a schedule, never a guessed departure time.
 *
 * Fetched by the poller only, a station at a time, refreshed daily; the
 * result rides in the shared arrivals document under `schedule`.
 */
import { deadlineAfter } from "./bts";
import { upstreamAuthHeaders, upstreamUrl, type UpstreamEndpoint } from "./upstream-relay";
const STATION_LIST_PATH = "/api/RouteMap/StationList?lang=en";
const FREQUENCY_PATH = "/api/Service/FrequencyStation";
const FIRST_LAST_PATH = "/api/RouteMap/FirstTrainLastTrain";
/** The timetable calls are small; a couple of seconds is plenty. */
const TIMEOUT_MS = 4_000;

/** One service band: trains at `every` minutes between `from` and `to` (HH:MM). */
export interface ScheduleBand {
  from: string;
  to: string;
  /** Minutes between trains; the upstream sometimes lists two patterns for one band. */
  every: number[];
}

/**
 * What the app needs to describe a station's scheduled service. Times are
 * Bangkok wall-clock (`data.time` is the same clock).
 */
export interface StationSchedule {
  /** Monday-Friday bands. */
  weekday: ScheduleBand[];
  /** Weekends and public holidays, as upstream labels it ("Holiday"). */
  holiday: ScheduleBand[];
  /** Earliest departure of the day, HH:MM. */
  first: string;
  /** Latest departure of the day, HH:MM. */
  last: string;
}

export type ScheduleMap = Record<string, StationSchedule>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * "6.30" means 6 min 30 s - minutes and seconds after the dot, not a
 * decimal. Values that don't parse are dropped rather than shown wrong.
 */
function headwayMinutes(value: string): number | null {
  const match = /^(\d{1,3})(?:[.:](\d{1,2}))?$/.exec(value);
  if (!match) return null;
  const whole = Number(match[1]);
  const frac = match[2] ? Number(match[2]) : 0;
  // Two-digit fraction is seconds ("2.30" = 2:30); one digit is tenths.
  const minutes = whole + (match[2]?.length === 1 ? frac / 10 : frac / 60);
  return minutes > 0 && minutes < 180 ? Math.round(minutes * 10) / 10 : null;
}

function bandsOf(value: unknown): ScheduleBand[] {
  if (!Array.isArray(value)) return [];
  const bands: ScheduleBand[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const { ServiceHours, Time } = raw as { ServiceHours?: unknown; Time?: unknown };
    const hours = /^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/.exec(text(ServiceHours));
    if (!hours) continue;
    const every = (Array.isArray(Time) ? Time : []).map((t) => headwayMinutes(text(t))).filter((t): t is number => t !== null);
    if (every.length === 0) continue;
    bands.push({ from: hours[1], to: hours[2], every });
  }
  return bands;
}

/** HH:MM → minutes after midnight; "24:00" is the end of the day, not 00:00. */
function minuteOfDay(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** What to tell a rider right now, from the published timetable alone. */
export type ScheduledService =
  | { kind: "service"; every: number[] }
  | { kind: "closed"; first: string; last: string }
  | null;

/**
 * The band covering `now` (Bangkok), or the day's first/last times when no
 * band does - overnight, before the first train, after the last.
 *
 * `now` is a real instant, so the day type and clock come from Bangkok's own
 * offset, not the device's: a rider in London still sees Bangkok service
 * hours. Public holidays can't be known here, so Saturday and Sunday take
 * the holiday bands (upstream's weekday rows are "Day").
 */
export function scheduleNow(schedule: StationSchedule | undefined | null, now: number): ScheduledService {
  if (!schedule || typeof schedule !== "object") return null;
  const parts = bangkokParts(now);
  if (!parts) return null;
  // The document is relayed third-party data: read it defensively.
  const bands = Array.isArray(parts.weekend ? schedule.holiday : schedule.weekday)
    ? (parts.weekend ? schedule.holiday : schedule.weekday)
    : [];
  const minute = minuteOfDay(parts.time);
  if (minute !== null) {
    for (const band of bands) {
      if (!band || typeof band !== "object") continue;
      const every = Array.isArray(band.every)
        ? band.every.filter((n): n is number => typeof n === "number" && n > 0 && n < 180)
        : [];
      if (every.length === 0) continue;
      const from = minuteOfDay(String(band.from ?? ""));
      const to = minuteOfDay(String(band.to ?? ""));
      if (from === null || to === null) continue;
      if (minute >= from && minute < to) return { kind: "service", every };
    }
  }
  const first = typeof schedule.first === "string" ? schedule.first : "";
  const last = typeof schedule.last === "string" ? schedule.last : "";
  if (!/^\d{2}:\d{2}$/.test(first) || !/^\d{2}:\d{2}$/.test(last)) return null;
  return { kind: "closed", first, last };
}

function bangkokParts(now: number): { weekend: boolean; time: string } | null {
  try {
    const format = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = format.formatToParts(new Date(now));
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    const weekday = get("weekday");
    const hour = get("hour");
    const minute = get("minute");
    if (!/^\d{2}$/.test(hour) || !/^\d{2}$/.test(minute)) return null;
    // Intl renders midnight as "24" in some locales/engines.
    const hh = hour === "24" ? "00" : hour;
    return { weekend: weekday === "Sat" || weekday === "Sun", time: `${hh}:${minute}` };
  } catch {
    return null;
  }
}

/** "6" / "2.5" - how a headway is shown after "every". */
export function headwayLabel(every: number[]): string {
  const sorted = [...every].sort((a, b) => a - b);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined) return "";
  return first === last ? String(first) : `${first}–${last}`;
}

interface StationListEntry {
  StationKey?: unknown;
  StationId?: unknown;
}

interface FrequencyEntry {
  Day?: unknown;
  Holiday?: unknown;
}

interface FirstLastPayload {
  StationInfo?: { FirstTrain?: unknown; LastTrain?: unknown };
}

function earliest(times: unknown): string {
  if (!Array.isArray(times)) return "";
  const values = times
    .map((t) => text((t as { Time?: unknown })?.Time))
    .filter((t) => /^\d{2}:\d{2}$/.test(t))
    .sort();
  return values[0] ?? "";
}

function latest(times: unknown): string {
  if (!Array.isArray(times)) return "";
  const values = times
    .map((t) => text((t as { Time?: unknown })?.Time))
    .filter((t) => /^\d{2}:\d{2}$/.test(t))
    .sort();
  // After midnight a "00:04" departure is the last train of the service day,
  // not the first: it sorts first as a string, so take the smallest.
  const afterMidnight = values.find((t) => Number(t.slice(0, 2)) < 4);
  return afterMidnight ?? values[values.length - 1] ?? "";
}

async function postJson(
  path: string,
  body: unknown,
  signal: AbortSignal,
  endpoint?: UpstreamEndpoint,
): Promise<unknown> {
  const res = await fetch(upstreamUrl(path, endpoint), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...upstreamAuthHeaders(endpoint) },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`timetable ${res.status} for ${path}`);
  return res.json();
}

/**
 * Timetables for `codes`, a batch at a time (each station costs two calls).
 * A station that fails is simply absent from the result - the caller keeps
 * whatever it already had and retries it later. Nothing here is allowed to
 * break the live poll, so every failure is contained.
 */
export async function fetchSchedules(
  codes: string[],
  deadline?: AbortSignal,
  endpoint?: UpstreamEndpoint,
): Promise<ScheduleMap> {
  const out: ScheduleMap = {};
  if (codes.length === 0) return out;
  const budget = deadlineAfter(TIMEOUT_MS);
  const signal = deadline ? AbortSignal.any([budget.signal, deadline]) : budget.signal;
  try {
    const list = (await postJson(STATION_LIST_PATH, {}, signal, endpoint)) as { data?: unknown };
    const ids = new Map<string, number>();
    if (Array.isArray(list.data)) {
      for (const line of list.data as { StationList?: unknown }[]) {
        if (!Array.isArray(line?.StationList)) continue;
        for (const station of line.StationList as StationListEntry[]) {
          const key = text(station?.StationKey);
          const id = typeof station?.StationId === "number" ? station.StationId : Number(station?.StationId);
          if (key && Number.isInteger(id)) ids.set(key, id);
        }
      }
    }
    await Promise.all(
      codes.map(async (code) => {
        const id = ids.get(code);
        if (id === undefined) return;
        try {
          const [frequency, firstLast] = await Promise.all([
            postJson(FREQUENCY_PATH, { StationID: id }, signal, endpoint),
            postJson(FIRST_LAST_PATH, { StationID: id }, signal, endpoint),
          ]);
          const rows = (frequency as { data?: unknown }).data;
          const row = Array.isArray(rows) ? (rows[0] as FrequencyEntry | undefined) : undefined;
          const weekday = bandsOf(row?.Day);
          const holiday = bandsOf(row?.Holiday);
          const info = (firstLast as { data?: FirstLastPayload }).data?.StationInfo;
          if (weekday.length === 0 && holiday.length === 0) return;
          out[code] = {
            weekday,
            holiday,
            first: earliest(info?.FirstTrain),
            last: latest(info?.LastTrain),
          };
        } catch {
          // Contained: a missing timetable is not an outage.
        }
      }),
    );
    return out;
  } finally {
    budget.clear();
  }
}
