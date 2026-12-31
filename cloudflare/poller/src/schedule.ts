import { ageMs, type Arrivals } from "../../../lib/bts";
import type { Incident, PollReport, UpstreamStatus } from "../../../lib/arrivals-document";

/**
 * The poller's decisions, as pure functions of time and what happened last:
 * when to poll next, which stations to poll, and how healthy the upstream
 * looks. Kept apart from the Durable Object so they are unit-tested without
 * a runtime (test/schedule.test.ts).
 */

/** The published document's key in the R2 bucket (served as live.<domain>/arrivals.json). */
export const DOCUMENT_KEY = "arrivals.json";

/**
 * Alarm cadence while trains run. This was 10s while the upstream was cheap
 * to reach directly from Cloudflare; since 2026-12-12 the calls go through a
 * relay on a home line (see server/relay), so the cadence is deliberately
 * slow. To call the upstream less, lower BATCH rather than raising this: the
 * live train markers only trust readings under FRESH_FOR_MS (90s) old, so a
 * longer gap between alarms would blink every train off the map in between.
 */
export const ACTIVE_INTERVAL_MS = 90_000;
/**
 * BTS runs roughly 05:15-00:30 Bangkok time, so between these minutes (local)
 * the poller does not call the upstream at all: the trains are parked, and the
 * only thing a call could say is "not running" - which the client's timetable
 * already answers for free. The window leaves margin either side, so the last
 * alarm before it still has trains and the first one after it does too.
 */
export const QUIET_START_MIN = 1 * 60 + 15;
export const QUIET_END_MIN = 4 * 60 + 45;
/**
 * Stations polled per alarm: a quarter of the network, so every station
 * refreshes about every 6 minutes at ~10 calls a minute. It was 31 (~21 calls a
 * minute) until the origin began refusing the relay's address on 2026-12-28;
 * whether volume caused that is unproven, but one home line should ask for as
 * little as the cards can live with. Countdowns run on between readings.
 */
export const BATCH = 15;
/** Stations polled per alarm while the upstream is down: just enough to notice it's back. */
export const PROBE = 3;
/** Whole failed cycles in a row before the upstream counts as down. */
export const DOWN_AFTER_CYCLES = 2;
/**
 * Longest wait between probes while down. Reached only after ~20 minutes of
 * failure: by then it is a long outage or a block, and steady probing can only
 * prolong a block. The cost is noticing recovery up to 15 minutes late.
 */
export const MAX_BACKOFF_MS = 15 * 60_000;
/**
 * First wait between probes while down. Independent of the active cadence:
 * recovery is worth noticing quickly even though normal polls are slow.
 */
export const BACKOFF_START_MS = 20_000;
/** Outages kept in the published history. */
export const MAX_INCIDENTS = 10;

const BANGKOK_UTC_OFFSET_MIN = 7 * 60;

export function isQuietHours(now: number): boolean {
  const d = new Date(now);
  const bangkokMinutes = (d.getUTCHours() * 60 + d.getUTCMinutes() + BANGKOK_UTC_OFFSET_MIN) % (24 * 60);
  return bangkokMinutes >= QUIET_START_MIN && bangkokMinutes < QUIET_END_MIN;
}

/**
 * Milliseconds from `now` (inside the quiet window) until polling resumes.
 * Exact to the second, so the first alarm of the day lands on 04:45:00 rather
 * than drifting a few minutes later each night.
 */
export function msUntilQuietEnd(now: number): number {
  const d = new Date(now);
  const bangkokMinutes = (d.getUTCHours() * 60 + d.getUTCMinutes() + BANGKOK_UTC_OFFSET_MIN) % (24 * 60);
  const minutes = bangkokMinutes < QUIET_END_MIN ? QUIET_END_MIN - bangkokMinutes : 24 * 60 - bangkokMinutes + QUIET_END_MIN;
  return minutes * 60_000 - d.getUTCSeconds() * 1000 - d.getUTCMilliseconds();
}

/**
 * Delay until the next alarm: the active cadence, the end of the quiet window
 * (one alarm, hours away, with nothing to do in between), or - while the
 * upstream is down - an exponential backoff (20s, 40s, 80s, ... capped at
 * MAX_BACKOFF_MS) so a broken upstream isn't hammered and the Durable Object
 * isn't kept awake for nothing. The backoff is its own scale, not a multiple
 * of the active cadence, which is much slower than it.
 */
export function nextIntervalMs(now: number, health: Health): number {
  if (isQuietHours(now)) return msUntilQuietEnd(now);
  if (health.failedCycles < DOWN_AFTER_CYCLES) return ACTIVE_INTERVAL_MS;
  return Math.min(MAX_BACKOFF_MS, BACKOFF_START_MS * 2 ** (health.failedCycles - DOWN_AFTER_CYCLES));
}

/**
 * How often any one station actually gets refreshed: an alarm covers BATCH of
 * them, so a full sweep takes ceil(stations / BATCH) alarms. This - not the
 * alarm interval - is what the published `poll.everyMs` reports, because it is
 * what decides how old a reading shown on a station card can be.
 */
export function stationRefreshMs(intervalMs: number, stations: number): number {
  return intervalMs * Math.max(1, Math.ceil(stations / BATCH));
}

/** How many stations to poll this alarm. */
export function batchSize(health: Health): number {
  return health.status.state === "down" ? PROBE : BATCH;
}

/** The `count` codes with the oldest readings (never-read ones first). */
export function stalest(codes: string[], held: Record<string, Arrivals>, now: number, count: number): string[] {
  const age = (code: string) => (held[code] ? ageMs(held[code].timestamp, now) : Number.MAX_SAFE_INTEGER);
  return [...codes].sort((a, b) => age(b) - age(a)).slice(0, count);
}

/** Short reason for the published poll report: an HTTP status, "timeout", "deadline" or "error". */
export function failureReason(err: unknown, deadline: AbortSignal): string {
  if (deadline.aborted) return "deadline";
  if (err instanceof Error) {
    if (err.name === "TimeoutError" || err.name === "AbortError") return "timeout";
    const status = /upstream (\d{3})/.exec(err.message);
    if (status) return status[1];
    if (err.message.includes("malformed")) return "malformed";
  }
  return "error";
}

/** What the poller remembers about upstream health between alarms (persisted). */
export interface Health {
  /** Whole cycles in a row where no station answered. */
  failedCycles: number;
  /** When the current run of failed cycles began (ISO), or null. */
  failingSince: string | null;
  status: UpstreamStatus;
}

export function initialHealth(now: number): Health {
  return {
    failedCycles: 0,
    failingSince: null,
    status: { state: "ok", since: new Date(now).toISOString(), lastSuccessAt: null, incidents: [] },
  };
}

/**
 * The one thing worth waking someone up for, as the text of a single push
 * (or null). Transitions only, so a long outage alerts once: health is
 * persisted between alarms, which is what makes "was it already down" part of
 * the answer rather than extra state.
 *
 * The reason is in the message on purpose. A `401` means the Worker's
 * RELAY_KEY and the relay's key disagree; a `403` means the upstream refused
 * the relay's address. Same symptom on the site, different fixes, and the
 * alert is the only place that distinction reaches a human quickly.
 */
export function alertFor(prev: Health, next: Health, report: PollReport, now: number): string | null {
  const failed = Object.values(report.failed);
  const refused = failed.length > 0 && failed.every((reason) => reason === "401" || reason === "403");
  const url = "https://bangkok-transit.com";
  const wasDown = prev.status.state === "down";
  const isDown = next.status.state === "down";

  // Refused outright: no amount of waiting fixes a wrong key or a blocked
  // address, so say so on the first cycle instead of after the backoff.
  if (refused) {
    if (prev.failedCycles > 0) return null;
    return `BTS relay refused (${failed[0]}) - check RELAY_KEY and the relay address. ${url}`;
  }

  if (!wasDown && isDown) {
    return `BTS live times are down since ${report.at.slice(11, 16)} UTC (${report.ok}/${report.polled} stations answered${failed[0] ? `, ${failed[0]}` : ""}). ${url}`;
  }

  if (wasDown && !isDown) {
    // prev is the outage's own clock: next.status.since moved to "now" on
    // recovery, so measuring from it would always say one minute.
    const minutes = Math.max(1, Math.round((now - Date.parse(prev.status.since)) / 60_000));
    return `BTS live times are back after ${minutes} min. ${url}`;
  }

  return null;
}

/** Health after a poll that tried `polled` stations and heard back from `ok`. */
export function nextHealth(prev: Health, polled: number, ok: number, now: number): Health {
  if (polled === 0) return prev;
  const at = new Date(now).toISOString();
  const { status } = prev;

  if (ok > 0) {
    const state = ok === polled ? "ok" : "degraded";
    const incidents: Incident[] =
      status.state === "down" && status.incidents[0]?.end === null
        ? [{ ...status.incidents[0], end: at }, ...status.incidents.slice(1)]
        : status.incidents;
    return {
      failedCycles: 0,
      failingSince: null,
      status: {
        state,
        since: state === status.state ? status.since : at,
        lastSuccessAt: at,
        incidents,
      },
    };
  }

  const failedCycles = prev.failedCycles + 1;
  const failingSince = prev.failingSince ?? at;
  if (failedCycles < DOWN_AFTER_CYCLES) {
    return {
      failedCycles,
      failingSince,
      status: { ...status, state: "degraded", since: status.state === "degraded" ? status.since : at },
    };
  }
  if (status.state === "down") return { failedCycles, failingSince, status };
  return {
    failedCycles,
    failingSince,
    status: {
      ...status,
      state: "down",
      since: failingSince,
      incidents: [{ start: failingSince, end: null }, ...status.incidents].slice(0, MAX_INCIDENTS),
    },
  };
}
