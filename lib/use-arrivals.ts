"use client";

import { useEffect, useMemo, useState } from "react";
import { ageMs, freshFor, isFresh } from "./bts";
import type { StationSchedule } from "./bts-schedule";
import { serverNow, useArrivalsStore, type ArrivalsEntry } from "./arrivals-store";
import { useNow } from "./use-now";

export interface UseArrivalsResult {
  /** Only a fresh operator reading can drive a countdown. */
  data: ArrivalsEntry | null;
  /** True while `data` is live (younger than FRESH_FOR_MS); false means it's last-known. */
  live: boolean;
  /**
   * False until this tab has heard from the server once, so callers can tell
   * "still loading" apart from "no times right now".
   */
  settled: boolean;
  /** The live (server-corrected) clock this result was checked against; reuse it for countdowns. */
  now: number;
  /** True when the poller reports the upstream API itself is down. */
  upstreamDown: boolean;
  /** True when the device has no connection, so live times can't update. */
  offline: boolean;
}

/**
 * Reads arrivals from the shared store. There is no per-station fetch: the
 * store is refreshed from the one shared snapshot (ARRIVALS_URL), so
 * opening a station never causes a request of its own.
 *
 */
export function useArrivals(code: string | null): UseArrivalsResult {
  const entry = useArrivalsStore((s) => (code ? (s.map[code] ?? null) : null));
  const connected = useArrivalsStore(s => s.connected);
  const settled = useArrivalsStore((s) => s.settled);
  const upstreamDown = useArrivalsStore((s) => s.upstream === "down");
  const offline = useArrivalsStore((s) => s.offline);
  const clockOffsetMs = useArrivalsStore((s) => s.clockOffsetMs);
  const poll = useArrivalsStore((s) => s.poll);
  const tick = useNow();
  const [crossedAt, setCrossedAt] = useState(0);

  useEffect(() => {
    if (!entry) return;
    const age = ageMs(entry.timestamp, serverNow());
    const freshForMs = freshFor(poll);
    const next = age < freshForMs ? freshForMs : null;
    if (next === null) return;
    const timer = setTimeout(() => setCrossedAt(Date.now()), next - age + 50);
    return () => clearTimeout(timer);
  }, [entry, clockOffsetMs, crossedAt, poll]);

  // Measured on the server's clock, not the device's (see serverNow). The
  // tick, a threshold crossing, a new entry, or a new offset re-evaluates it.
  const now = useMemo(() => serverNow(), [tick, crossedAt, entry, clockOffsetMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = useMemo(() => {
    if (!connected || offline || upstreamDown || !entry || ageMs(entry.timestamp, now) < -5000 || !isFresh(entry.timestamp, now, poll)) return null;
    return { ...entry, platforms: entry.platforms.filter(p => !p.carried_from) };
  }, [connected, offline, upstreamDown, entry, now, poll]);
  const live = data !== null;
  return { data, live, settled: settled || offline, now, upstreamDown, offline };
}

/**
 * The published timetable for a station, from the shared document. Only used
 * when there is no live train to show - it is a schedule, not a departure.
 */
export function useStationSchedule(code: string | null): StationSchedule | null {
  return useArrivalsStore((s) => (code ? (s.schedule[code] ?? null) : null));
}
