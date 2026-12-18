import { nearestStations } from "@/lib/nearest-station";
import { findPath, walkEstimate } from "@/lib/transit-graph";
import { buildRouteAlternatives, type RouteAlternative } from "@/lib/itinerary";
import {
  buildJourneyPlan,
  confirmJourneyStep,
  estimateJourneyProgress,
  type JourneyPlan,
  type JourneyProgress,
  type JourneyStep,
} from "@/lib/journey-progress";
import { computeFare, type FareResult } from "@/lib/fares";
import type { PathResult } from "@/lib/transit-graph";
import { tripTiming, type TripTiming } from "@/lib/trip-time";
import type { LineKey, Station } from "@/data/stations";
import type { Strings } from "@/lib/i18n-strings";
import { FARE_DATA } from "./fare-data";
import type { Endpoint } from "./types";

export interface AccessWalk {
  meters: number;
  minutes: number;
}

export interface TripResolution {
  anchorFrom: Station;
  anchorTo: Station;
  accessStart: AccessWalk | null;
  accessEnd: AccessWalk | null;
}

export interface PlanOption extends RouteAlternative {
  /** Door-to-door minutes including the walk to/from a place's station. */
  totalMinutes: number;
  totalWalkMeters: number;
  timing: TripTiming;
  fare: FareResult | null;
  accessStart: AccessWalk | null;
  accessEnd: AccessWalk | null;
  journey: JourneyPlan;
}

export type TripPlanResult =
  | { status: "ok"; resolution: TripResolution; options: PlanOption[] }
  | { status: "same" }
  | { status: "nearby"; station: Station; startMeters: number; endMeters: number }
  | { status: "no-route" };

function candidates(endpoint: Endpoint): { station: Station; meters: number }[] {
  if (endpoint.kind === "station") return [{ station: endpoint.station, meters: 0 }];
  return nearestStations(endpoint.place.lat, endpoint.place.lon, { limit: 3 });
}

function accessWalk(meters: number): AccessWalk | null {
  return meters > 0 ? { meters, minutes: walkEstimate(meters) } : null;
}

function extendedJourney(
  path: PathResult,
  totalMinutes: number,
  accessStart: AccessWalk | null,
  accessEnd: AccessWalk | null,
  anchorFrom: Station,
  anchorTo: Station,
): JourneyPlan {
  const base = buildJourneyPlan(path, totalMinutes);
  const steps: JourneyStep[] = [...base.steps];
  if (accessStart) {
    steps.unshift({
      id: "access-start",
      kind: "walk",
      action: "walk",
      station: anchorFrom,
      to: anchorFrom,
      line: null,
      minutes: Math.max(1, Math.round(accessStart.minutes)),
      walkMeters: accessStart.meters,
    });
  }
  if (accessEnd) {
    const finalWalk: JourneyStep = {
      id: "access-end",
      kind: "walk",
      action: "walk",
      station: anchorTo,
      to: anchorTo,
      line: null,
      minutes: Math.max(1, Math.round(accessEnd.minutes)),
      walkMeters: accessEnd.meters,
    };
    if (steps[steps.length - 1]?.action === "arrive") steps.splice(steps.length - 1, 0, finalWalk);
    else steps.push(finalWalk);
  }
  return {
    signature: `${base.signature}${accessStart ? "|access-start" : ""}${accessEnd ? "|access-end" : ""}`,
    steps,
    minutes: totalMinutes,
  };
}

/**
 * Plan a journey between endpoints (station or place). Places resolve to one
 * of their nearest stations, choosing the pair with the quickest total
 * including the walk; the rail alternatives themselves come from
 * lib/itinerary's buildRouteAlternatives, with scheduled (not live) timing.
 */
export function buildTripPlans(from: Endpoint, to: Endpoint, now: number): TripPlanResult {
  if (from.kind === "station" && to.kind === "station" && from.station.code === to.station.code) {
    return { status: "same" };
  }

  const fromCandidates = candidates(from);
  const toCandidates = candidates(to);

  let best:
    | {
        anchorFrom: Station;
        anchorTo: Station;
        startMeters: number;
        endMeters: number;
        total: number;
      }
    | null = null;
  let nearbyPair: { station: Station; startMeters: number; endMeters: number } | null = null;

  for (const a of fromCandidates) {
    for (const b of toCandidates) {
      if (a.station.code === b.station.code) {
        nearbyPair ??= { station: a.station, startMeters: a.meters, endMeters: b.meters };
        continue;
      }
      const path = findPath(a.station.code, b.station.code);
      if (!path) continue;
      const total =
        path.minutes +
        (a.meters > 0 ? walkEstimate(a.meters) : 0) +
        (b.meters > 0 ? walkEstimate(b.meters) : 0);
      if (!best || total < best.total) {
        best = { anchorFrom: a.station, anchorTo: b.station, startMeters: a.meters, endMeters: b.meters, total };
      }
    }
  }

  if (!best) {
    if (nearbyPair) return { status: "nearby", ...nearbyPair };
    return { status: "no-route" };
  }

  const nowDate = new Date(now);
  const baseAlternatives = buildRouteAlternatives(best.anchorFrom.code, best.anchorTo.code, {
    now: nowDate,
    fareData: FARE_DATA,
  });
  if (baseAlternatives.length === 0) return { status: "no-route" };

  const accessStart = accessWalk(best.startMeters);
  const accessEnd = accessWalk(best.endMeters);
  const resolution: TripResolution = {
    anchorFrom: best.anchorFrom,
    anchorTo: best.anchorTo,
    accessStart,
    accessEnd,
  };

  const options: PlanOption[] = baseAlternatives.map((alternative) => {
    const timing = tripTiming(alternative.path, null, nowDate);
    const fare = computeFare(alternative.path, FARE_DATA, nowDate);
    const totalMinutes = Math.max(
      1,
      Math.round(
        alternative.minutes + (accessStart?.minutes ?? 0) + (accessEnd?.minutes ?? 0),
      ),
    );
    const totalWalkMeters =
      alternative.path.walkMeters + (accessStart?.meters ?? 0) + (accessEnd?.meters ?? 0);
    return {
      ...alternative,
      totalMinutes,
      totalWalkMeters,
      timing,
      fare,
      accessStart,
      accessEnd,
      journey: extendedJourney(
        alternative.path,
        totalMinutes,
        accessStart,
        accessEnd,
        best.anchorFrom,
        best.anchorTo,
      ),
    };
  });

  return { status: "ok", resolution, options };
}

export function resolveActiveOption(
  from: Endpoint,
  to: Endpoint,
  alternativeId: string,
  startedAt: number,
): { resolution: TripResolution; option: PlanOption } | null {
  const result = buildTripPlans(from, to, startedAt);
  if (result.status !== "ok") return null;
  const option = result.options.find((o) => o.id === alternativeId) ?? result.options[0];
  if (!option) return null;
  return { resolution: result.resolution, option };
}

/** Manual confirmation wins; otherwise progress is explicitly an elapsed-time estimate. */
export function journeyProgress(
  plan: JourneyPlan,
  startedAt: number,
  manualStep: number | null,
  now: number,
): JourneyProgress {
  if (manualStep !== null) return confirmJourneyStep(plan, manualStep);
  return estimateJourneyProgress(plan, startedAt, now);
}

export function uniquePathLines(path: PathResult): LineKey[] {
  const seen = new Set<LineKey>();
  const lines: LineKey[] = [];
  for (const leg of path.legs) {
    if (leg.mode === "ride" && leg.line && !seen.has(leg.line)) {
      seen.add(leg.line);
      lines.push(leg.line);
    }
  }
  return lines;
}

export function fareText(t: Strings, fare: FareResult | null): string {
  if (!fare) return t.fareUnavailable;
  if (fare.complete) return t.fareTotal(fare.total);
  return fare.total > 0 ? t.farePartial(fare.total) : t.fareUnavailable;
}
