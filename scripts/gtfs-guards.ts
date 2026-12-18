/**
 * Pure guards for the monthly OTP GTFS refresh (scripts/refresh-gtfs.ts).
 * They protect committed schedule data from a feed that is technically
 * parseable but has regressed to placeholder or implausible values.
 */

export interface HopLineLike {
  dwell?: number;
  hops?: Record<string, number>;
}

export interface HopTimesLike {
  feedVersion?: string;
  lines?: Record<string, HopLineLike>;
}

/**
 * OTP has previously shipped placeholder times (Yellow/Pink, and flat 2 min
 * Purple hops). If a line that had varied hop times suddenly collapses to a
 * single value for every hop, that is a placeholder regression rather than a
 * real timetable edit; refuse to overwrite the committed measured data.
 */
export function uniformHopRegression(previous: HopTimesLike, next: HopTimesLike): string | null {
  for (const [line, nextLine] of Object.entries(next.lines ?? {})) {
    const nextHops = nextLine.hops ?? {};
    const previousHops = previous.lines?.[line]?.hops ?? {};
    const nextKeys = Object.keys(nextHops);
    if (nextKeys.length < 3) continue;
    const nextValues = new Set(nextKeys.map((key) => nextHops[key]));
    const previousValues = new Set(Object.values(previousHops));
    if (nextValues.size === 1 && previousValues.size > 1) {
      return `${line}: hops collapsed from ${previousValues.size} distinct values to uniform ${[...nextValues][0]} min`;
    }
  }
  return null;
}

/**
 * Reject a feed where a large share of previously measured hops moved by more
 * than half at once. Small rounding/ timetable updates pass; a wholesale
 * rescaling or unit/format change is flagged for the owner.
 */
export function grossHopShift(previous: HopTimesLike, next: HopTimesLike): string | null {
  for (const [line, nextLine] of Object.entries(next.lines ?? {})) {
    const nextHops = nextLine.hops ?? {};
    const previousHops = previous.lines?.[line]?.hops ?? {};
    const shared = Object.keys(nextHops).filter((key) => typeof previousHops[key] === "number" && previousHops[key] > 0);
    if (shared.length < 5) continue;
    const moved = shared.filter((key) => Math.abs(nextHops[key] - previousHops[key]) / previousHops[key] > 0.5);
    if (moved.length / shared.length > 0.25) {
      return `${line}: ${moved.length}/${shared.length} measured hops moved by more than 50%`;
    }
  }
  return null;
}

/** A mirrored/old feed should never silently move the committed data backwards. */
export function feedVersionRegression(previous?: string | null, next?: string | null): string | null {
  if (!previous || !next || !/^\d{8}$/.test(previous) || !/^\d{8}$/.test(next)) return null;
  if (next < previous) return `feed version went backwards from ${previous} to ${next}`;
  return null;
}
