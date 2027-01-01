import type { Arrivals } from "./bts";
import { upcomingTrains } from "./format-eta";
import { getService, minutesUntilLast, scheduledWaitMinutes, serviceStatus, type ServiceStatus } from "./service-hours";
import type { LineKey, Station } from "@/data/stations";
import type { PathResult } from "./transit-graph";

/**
 * The route sheet's total used to exclude the wait for the first train while
 * showing the next train beside it: two different answers in one panel. This
 * is the one place that adds them together, so the header, the sheet and the
 * service warning can never disagree.
 */
export interface TripTiming {
  /** Door-to-door minutes, including the expected wait for the first train. */
  minutes: number;
  /** Expected wait that was added, or null when it could not be estimated. */
  waitMinutes: number | null;
  /** True when the wait came from a live arrival rather than a timetable. */
  waitLive: boolean;
  service: ServiceStatus | null;
  firstTrain: string | null;
  /** Clock time of the last train on the line the rider boards first. */
  lastTrain: string | null;
  /**
   * True when the wait for the first train would put the rider at the station
   * after that line's last departure: the sheet can plan the trip, but no
   * train will come. Only set while the line is running (outside service the
   * not-started/ended message already explains why).
   */
  lastTrainRisk: boolean;
  /** Door to door: walk to the station, wait, ride and change, walk at the far end. */
  totalMinutes: number;
  /** Every boarding the rider could not make, not just the first. */
  warnings: ServiceWarning[];
}

export interface ServiceWarning {
  /** "closed": not running now. "lastTrain": running now, gone before the rider gets there. */
  kind: "ended" | "notStarted" | "lastTrain";
  line: LineKey;
  station: Station;
  first: string;
  last: string;
}

export interface TripWalks {
  accessMinutes?: number;
  egressMinutes?: number;
}

/**
 * Check each boarding at the time the rider would reach it. A trip that starts
 * on a line still running can end on one that has shut.
 */
function serviceWarnings(path: PathResult, offsetMinutes: number, now: number | Date): ServiceWarning[] {
  const out: ServiceWarning[] = [];
  path.legs.forEach((leg, i) => {
    const next = path.legs[i + 1];
    if (!leg.boardToward || !next?.line) return;
    const line = next.line;
    const timetable = getService(line);
    if (!timetable) return;
    // Minutes until the rider is on that platform.
    const lead = offsetMinutes + (leg.atMinutes ?? 0);
    const then = serviceStatus(line, new Date(now).getTime() + lead * 60_000);
    const untilLast = minutesUntilLast(line, now);
    // Running now but gone by then is its own warning; a line that opens on the way is none.
    const missed = serviceStatus(line, now) === "running" && untilLast !== null && untilLast < lead;
    const kind = missed ? "lastTrain" : then === "running" ? null : then;
    if (kind) out.push({ kind, line, station: leg.station, first: timetable.first, last: timetable.last });
  });
  return out;
}

/** The first ride leg is the one whose wait matters: changes already carry the router's change penalty. */
export function firstRideLeg(path: PathResult) {
  // The incoming hop owns the line. The preceding station owns boardToward.
  const index = path.legs.findIndex(leg => leg.mode === "ride" && leg.line);
  if (index < 0) return null;
  const ride = path.legs[index];
  return index === 0 ? ride : { ...path.legs[index - 1], line: ride.line };
}

/**
 * Live wait when the station has a fresh arrival in the route's direction,
 * otherwise half the line's headway at this hour. Returns null only when the
 * path has no ride at all (a pure walk) or the line has no timetable entry.
 */
export function tripTiming(
  path: PathResult,
  arrivals: Arrivals | null,
  now: number | Date = Date.now(),
  walks: TripWalks = {},
): TripTiming {
  const access = walks.accessMinutes ?? 0;
  const egress = walks.egressMinutes ?? 0;
  const leg = firstRideLeg(path);
  if (!leg || !leg.line) {
    return {
      minutes: path.minutes,
      waitMinutes: null,
      waitLive: false,
      service: null,
      firstTrain: null,
      lastTrain: null,
      lastTrainRisk: false,
      totalMinutes: Math.round(path.minutes + access + egress),
      warnings: [],
    };
  }

  const service = serviceStatus(leg.line, now);
  let waitMinutes: number | null = null;
  let waitLive = false;

  if (arrivals && arrivals.service_active && leg.boardToward) {
    const platform = arrivals.platforms.find((p) => p.direction_key === leg.boardToward?.code);
    if (platform) {
      // The first train the rider can actually reach on foot.
      const next = upcomingTrains(platform.trains, arrivals.timestamp, typeof now === "number" ? now : now.getTime()).find(
        ({ left }) => left !== null && left >= access,
      );
      if (next?.left !== null && next?.left !== undefined) {
        waitMinutes = Math.max(0, next.left - access);
        waitLive = true;
      }
    }
  }

  if (waitMinutes === null && service === "running") waitMinutes = scheduledWaitMinutes(leg.line, now);

  const timetable = getService(leg.line);
  // The rider reaches the platform after `waitMinutes`; if that is past the
  // last departure from the terminus, the plan cannot be ridden.
  const untilLast = minutesUntilLast(leg.line, now);
  const lastTrainRisk = service === "running" && untilLast !== null && untilLast < (waitMinutes ?? 0);

  return {
    minutes: path.minutes + (waitMinutes ?? 0),
    waitMinutes,
    waitLive,
    service,
    firstTrain: timetable?.first ?? null,
    lastTrain: timetable?.last ?? null,
    lastTrainRisk,
    totalMinutes: Math.round(access + (waitMinutes ?? 0) + path.minutes + egress),
    warnings: serviceWarnings(path, access + (waitMinutes ?? 0), now),
  };
}
