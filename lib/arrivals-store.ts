"use client";

import { useSettingsStore } from "@/lib/settings-store";
import { create } from "zustand";
import { ageMs, isShowable, isValidArrivals, type Arrivals } from "./bts";
import { ARRIVALS_URL } from "./arrivals-url";
import { readSchedules, saveSchedules } from "./offline-schedule";
import type { ScheduleMap } from "./bts-schedule";
import {
  carryOverPlatforms,
  type ArrivalsDocument,
  type PollReport,
  type UpstreamState,
} from "./arrivals-document";

/**
 * One shared arrivals store for the whole app, fed by the one shared
 * snapshot (ARRIVALS_URL, lib/arrivals-url.ts). Seeded from localStorage on mount so times are on
 * screen the instant a station card opens, then polled for as long as the
 * page is open - minutes or days.
 *
 * If updates stall, the last-known times stay on screen (counted down, with
 * their age shown) rather than disappearing - a slightly old time beats an
 * empty card. Only entries past MAX_SHOW_AGE_MS are dropped: in the seed,
 * on each poll, and on every render (lib/use-arrivals.ts).
 */

/** Steady-state poll. Served by the CDN, so this costs the server nothing per user. */
const POLL_MS = 15_000;
/**
 * Slower cadences for a weaker link: every request is answered by the CDN, but
 * it still wakes the radio and costs the rider data. 3G gets half the rate,
 * 2G / Data Saver a quarter. The times stay just as honest - a reading stops
 * being shown as live at the same age either way (lib/bts.ts).
 */
const MEDIUM_POLL_MS = 30_000;
const SLOW_POLL_MS = 60_000;
/**
 * A first-time visitor can arrive while the shared snapshot is still filling
 * in after a cold start. Poll fast until every live station has arrived.
 */
const FAST_POLL_MS = 2_000;
const MAX_FAST_POLLS = 15;
/**
 * Coming back (tab shown again, back online, restored from the back/forward
 * cache) after a while can find the shared snapshot cold too - if nobody else
 * was using the app, the server just started a fresh poll. Allow a few quick
 * retries then, so the times appear in seconds rather than after a full
 * POLL_MS. Only these user-return events grant them, so it can't loop.
 */
const RESUME_FAST_POLLS = 5;
/**
 * Backstop for a poll chain that silently died (a timer dropped while the
 * phone slept, say): if no poll has started for twice the current cadence
 * while the page is visible, start one.
 */
const WATCHDOG_FACTOR = 2;

const SNAPSHOT_KEY = "bts:arrivals:v1";
const CLOCK_OFFSET_KEY = "bts:clock-offset:v1";
/** Abandon a request that hasn't answered by now, so a hung connection can't stall polling. */
const REQUEST_TIMEOUT_MS = 10_000;

/** The Network Information API, where the browser has it (Chrome/Android; Safari has neither field). */
interface NetworkInformation {
  saveData?: boolean;
  effectiveType?: string;
  addEventListener?: (type: "change", listener: () => void) => void;
}

function networkInformation(): NetworkInformation | undefined {
  return (navigator as Navigator & { connection?: NetworkInformation }).connection;
}

/**
 * How often to poll on this link: 15 s normally, 30 s on 3G, 60 s on 2G/slow-2G
 * or with Data Saver on. A rider who asked to save data gets the slowest
 * cadence we have; an unknown connection is treated as fast (as it always was).
 */
export function pollIntervalMs(connection?: Pick<NetworkInformation, "saveData" | "effectiveType">): number {
  if (connection?.saveData) return SLOW_POLL_MS;
  if (connection?.effectiveType === "3g") return MEDIUM_POLL_MS;
  if (connection?.effectiveType === "2g" || connection?.effectiveType === "slow-2g") return SLOW_POLL_MS;
  return POLL_MS;
}

export type ArrivalsEntry = Arrivals;
export type ArrivalsMap = Record<string, ArrivalsEntry>;

interface ArrivalsStore {
  map: ArrivalsMap;
  /**
   * Server clock minus this device's clock, in ms, from the latest response.
   * Ages and countdowns are measured on the server's clock (see serverNow),
   * so on a phone whose clock is minutes off the countdowns are still right
   * and data is still flagged live or last-known correctly.
   */
  clockOffsetMs: number;
  /** True once this tab has heard back from (or failed to reach) the server at least once. */
  settled: boolean;
  connected: boolean;
  /** The upstream API's health per the latest document (null until known, or from an older poller). */
  upstream: UpstreamState | null;
  /**
   * True when the device reports no connection. Live times can't update, but
   * everything else in the app works from local data, so this only changes
   * what the time displays say - never blocks anything.
   */
  offline: boolean;
  /**
   * Published timetables from the latest document, per station code. Empty
   * until the poller has fetched them; used only when the live feed has
   * nothing to show for a station.
   */
  schedule: ScheduleMap;
  /**
   * The latest poll's report, including the poller's own cadence. Used to
   * judge freshness: overnight the poller slows to every 5 minutes, so the
   * same 90s rule would call every reading stale.
   */
  poll: PollReport | null;
  setMap: (map: ArrivalsMap) => void;
  setSchedule: (schedule: ScheduleMap) => void;
}

function readClockOffset(): number {
  try {
    const value = Number(window.localStorage.getItem(CLOCK_OFFSET_KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * The server's current time per this response: its `Date` header, plus the
 * `Age` header when the CDN answered from a copy it has held for a while.
 * Null when the header is missing or unparseable.
 */
export function serverNowFrom(res: Response): number | null {
  const date = Date.parse(res.headers.get("date") ?? "");
  if (Number.isNaN(date)) return null;
  const age = Number(res.headers.get("age") ?? 0);
  return date + (Number.isFinite(age) ? age * 1000 : 0);
}

/**
 * The latest server time seen, pinned to the monotonic clock. Unlike the
 * wall-clock offset, it can't be thrown off by the phone's clock changing
 * mid-session (an NTP sync, a timezone or manual change).
 */
let anchor: { serverMs: number; perfMs: number } | null = null;

/**
 * Best estimate of the server's current time: the later of the wall clock
 * corrected by the measured offset, and the monotonic clock run forward from
 * the last server response. Taking the later of two independent estimates
 * is deliberately conservative - a device clock jump or a monotonic clock
 * that paused while the phone slept can each only make data look *older*
 * (flagged as last-known, or dropped past MAX_SHOW_AGE_MS, a little early),
 * never newer than it is.
 */
export function serverNow(): number {
  const wall = Date.now() + useArrivalsStore.getState().clockOffsetMs;
  const mono = anchor ? anchor.serverMs + (performance.now() - anchor.perfMs) : -Infinity;
  return Math.max(wall, mono);
}

function readSnapshot(clockOffsetMs: number): ArrivalsMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    // A saved offset may be out of date (the phone's clock could have been
    // changed since), so it may only make the check stricter: an entry must
    // be recent enough by the device clock *and* by the saved offset. Worst
    // case the seed is dropped and times appear with the first poll instead.
    const now = Math.max(Date.now(), Date.now() + clockOffsetMs);
    const out: ArrivalsMap = {};
    for (const [code, value] of Object.entries(parsed as Record<string, unknown>)) {
      // A persisted entry can predate a schema change or just be corrupted -
      // validating before trusting its shape is what keeps the page alive.
      if (isValidArrivals(value) && isShowable(value.timestamp, now)) out[code] = value;
    }
    return out;
  } catch {
    return {};
  }
}

function writeSnapshot(map: ArrivalsMap) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(map));
  } catch {
    // storage full/unavailable - non-fatal, just skip persistence
  }
}

/**
 * The readings to hold after a poll: per station, the newer of what this tab
 * already has and what the server sent, minus anything too old to show.
 * Incoming entries are validated - the document is third-party data relayed
 * as-is.
 */
export function mergeReadings(held: ArrivalsMap, incoming: Record<string, unknown>, now: number): ArrivalsMap {
  const next: ArrivalsMap = {};
  for (const [code, data] of Object.entries(held)) {
    if (isShowable(data.timestamp, now)) next[code] = data;
  }
  for (const [code, data] of Object.entries(incoming)) {
    if (!isValidArrivals(data) || !isShowable(data.timestamp, now)) continue;
    const current = next[code];
    if (!current || ageMs(data.timestamp, now) <= ageMs(current.timestamp, now)) {
      // Newer wins, but not by erasing trains the older reading listed.
      next[code] = carryOverPlatforms(current, data, now);
    }
  }
  return next;
}

export const useArrivalsStore = create<ArrivalsStore>((set) => ({
  map: {},
  clockOffsetMs: 0,
  settled: false,
  connected: false,
  upstream: null,
  offline: false,
  poll: null,
  setMap: (map) => set({ map }),
  schedule: {},
  setSchedule: (schedule) => set({ schedule }),
}));

let started = false;

/** Seed from localStorage, fetch everything once, then poll. Idempotent. */
export function startArrivalsPolling() {
  if (started || typeof window === "undefined") return;
  started = true;

  // The saved offset only screens the seed (see readSnapshot). Until this
  // session's first response measures it afresh, render-time checks use the
  // stricter of the device clock and the saved offset too.
  const savedOffset = readClockOffset();
  const seeded = readSnapshot(savedOffset);
  useArrivalsStore.setState({ clockOffsetMs: Math.max(0, savedOffset) });
  if (Object.keys(seeded).length > 0) {
    useArrivalsStore.getState().setMap(seeded);
  }

  useArrivalsStore.setState({ offline: !navigator.onLine, schedule: readSchedules() });

  let fastPolls = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let lastPollStart = 0;
  // Re-read on a connection change; every scheduling decision uses this, so a
  // move to 3G slows the cadence without restarting the loop.
  let baseMs = pollIntervalMs(networkInformation());

  function stop() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  // Un-pausing fetches at once instead of waiting out the idle interval.
  let wasPaused = useSettingsStore.getState().settings.pauseLive;
  useSettingsStore.subscribe((state) => {
    const paused = state.settings.pauseLive;
    if (wasPaused && !paused) pollNow();
    wasPaused = paused;
  });

  /** Poll right now (unless one is already running), resetting the schedule. */
  function pollNow() {
    if (inFlight || document.hidden) return;
    stop();
    void poll();
  }

  /** The user is back: poll now, with a few quick retries if the snapshot is still filling. */
  function resume() {
    fastPolls = Math.min(fastPolls, MAX_FAST_POLLS - RESUME_FAST_POLLS);
    pollNow();
  }

  async function poll() {
    timer = null;
    // "Pause live updates" in Settings: no request at all; held times keep
    // counting down and, as they age, are shown as last-known (never as live).
    if (useSettingsStore.getState().settings.pauseLive) {
      // Settled: "nothing held" is the honest answer now, not "still checking".
      if (!useArrivalsStore.getState().settled) useArrivalsStore.setState({ settled: true });
      if (!document.hidden) timer = setTimeout(poll, baseMs);
      return;
    }
    inFlight = true;
    lastPollStart = Date.now();
    let complete = false;
    let answered = false;
    // No connection: don't fire a request that can only fail (it would just
    // wake the radio and log errors). The `online` event resumes polling at
    // once. Only the published timetable remains available meanwhile.
    if (!navigator.onLine) {
      useArrivalsStore.setState({ connected: false, offline: true, settled: true });
      inFlight = false;
      if (!document.hidden) timer = setTimeout(poll, baseMs);
      return;
    }
    try {
      // `no-cache` revalidates with the CDN's ETag on every poll, so an
      // unchanged document (overnight, an outage) costs a 304 instead of the
      // full body, yet is never served stale from this device's HTTP cache.
      // Still answered by the shared CDN copy, never by a per-user poll.
      const res = await fetch(ARRIVALS_URL, {
        cache: "no-cache",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) {
        const json = (await res.json()) as Partial<ArrivalsDocument> & { arrivals?: Record<string, unknown> };
        answered = true;
        useArrivalsStore.setState({ upstream: json.status?.state ?? null, connected: navigator.onLine, offline: !navigator.onLine, poll: json.poll ?? null });

        const measured = serverNowFrom(res);
        if (measured !== null) {
          anchor = { serverMs: measured, perfMs: performance.now() };
          const clockOffsetMs = measured - Date.now();
          useArrivalsStore.setState({ clockOffsetMs });
          try {
            window.localStorage.setItem(CLOCK_OFFSET_KEY, String(clockOffsetMs));
          } catch {
            // non-fatal
          }
        }
        const correctedNow = serverNow();

        // Merge, keeping the newer reading per station, rather than
        // replacing: an empty or partial answer (a poll that failed upstream,
        // a cold-start snapshot still filling) must not wipe last-known times this tab
        // already holds. Anything past MAX_SHOW_AGE_MS is dropped here.
        const next = mergeReadings(useArrivalsStore.getState().map, json.arrivals ?? {}, correctedNow);
        useArrivalsStore.getState().setMap(next);
        // The published timetable rides in the same document; it changes
        // rarely, so the store simply keeps the latest copy.
        if (json.schedule && typeof json.schedule === "object") {
          const schedule = saveSchedules(json.schedule);
          if (schedule) useArrivalsStore.getState().setSchedule(schedule);
        }
        writeSnapshot(next);
        // "Complete" comes from the server: the latest shared poll finished.
        // Not a count of stations, so a station upstream never answers for
        // can't keep every tab in fast-poll mode.
        complete = json.complete === true;
      }
    } catch {
      // Network hiccup or timeout: keep showing what's held (its age is shown
      // on the card); renders still drop anything past MAX_SHOW_AGE_MS.
      if (!navigator.onLine) useArrivalsStore.setState({ connected: false, offline: true });
    } finally {
      inFlight = false;
      if (!useArrivalsStore.getState().settled) useArrivalsStore.setState({ settled: true });
    }

    if (!answered) useArrivalsStore.setState({ connected: false });
    // The fast burst is a one-off for a cold first load, and ends for good
    // the first time the snapshot comes back complete. It is never reset:
    // otherwise one station that stays missing (its upstream call keeps
    // failing), or a long network outage, would burn a 2s-poll burst on every
    // cycle for every open tab. Outages retry at the normal cadence.
    if (complete) fastPolls = MAX_FAST_POLLS;
    // (resume() hands back a few of these for a cold snapshot after a return.)
    // Only a server that answered with a still-filling snapshot earns a quick
    // retry; a failed request (offline, timeout, error) waits the normal
    // cadence for this link, so an outage never burns through quick retries.
    let delay = baseMs;
    if (answered && !complete && fastPolls < MAX_FAST_POLLS) {
      fastPolls += 1;
      delay = FAST_POLL_MS;
    }
    if (!document.hidden) timer = setTimeout(poll, delay);
  }

  // Nobody can see a hidden tab's times, so stop polling there (battery,
  // data) and fetch straight away on return - the moment someone switches
  // back is exactly when they want fresh times. The same goes for coming
  // back online and for a page restored from the back/forward cache.
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : resume()));
  window.addEventListener("online", () => {
    useArrivalsStore.setState({ offline: false });
    resume();
  });
  window.addEventListener("offline", () => useArrivalsStore.setState({ connected: false, offline: true }));
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) resume();
  });
  // The phone moved between Wi-Fi, 3G and 2G (or Data Saver was switched on):
  // re-arm the wait at the new cadence. No fetch here - a change of network is
  // not a reason to send a request before the next one is due.
  networkInformation()?.addEventListener?.("change", () => {
    const next = pollIntervalMs(networkInformation());
    if (next === baseMs) return;
    baseMs = next;
    if (timer !== null) {
      stop();
      if (!document.hidden) timer = setTimeout(poll, baseMs);
    }
  });
  setInterval(() => {
    if (!document.hidden && !inFlight && Date.now() - lastPollStart > WATCHDOG_FACTOR * baseMs) pollNow();
  }, POLL_MS);

  void poll();
}
