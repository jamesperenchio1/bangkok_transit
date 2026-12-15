import { computeFare, type FareData } from "@/lib/fares";
import { findPath, type PathOptions, type PathResult } from "@/lib/transit-graph";
import { tripTiming } from "@/lib/trip-time";
import type { Arrivals } from "@/lib/bts";

/**
 * Meaningful alternatives for a rail journey.
 *
 * The router already knows how to trade time against changes and walking. We
 * ask it for those few preferences and then remove results that are not a real
 * choice: same legs, or a difference too small for a rider to care about.
 * This is deliberately not a general multi-objective router; 192 stations do
 * not need one, and unexplained weighted scores make comparisons harder.
 */
export interface RouteAlternative {
  id: string;
  path: PathResult;
  labels: ("fastest" | "fewest-changes" | "least-walking")[];
  /** Door-to-door estimate including the first wait. */
  minutes: number;
  waitMinutes: number | null;
  fareTotal: number | null;
  fareComplete: boolean;
  /** Differences from the fastest option, for plain-language comparison. */
  extraMinutes: number;
  fewerChanges: number;
  lessWalkingMeters: number;
}

export interface AlternativesInput {
  now?: Date;
  arrivals?: Arrivals | null;
  fareData?: FareData | null;
  baseOptions?: PathOptions;
  /** Below this a time difference is noise, not a distinct choice. */
  materialMinutes?: number;
  materialWalkMeters?: number;
}

const MATERIAL_MINUTES = 3;
const MATERIAL_WALK_METERS = 150;

function signature(path: PathResult): string {
  return path.legs
    .map((leg) => `${leg.mode}:${leg.line ?? ""}:${leg.station.code}:${leg.boardToward?.code ?? ""}`)
    .join("|");
}

export function buildRouteAlternatives(
  fromCode: string,
  toCode: string,
  input: AlternativesInput = {},
): RouteAlternative[] {
  if (!fromCode || !toCode || fromCode === toCode) return [];

  const now = input.now ?? new Date();
  const base = input.baseOptions ?? {};
  const searches: { id: string; options: PathOptions }[] = [
    { id: "fastest", options: base },
    { id: "fewer-changes", options: { ...base, fewerChanges: true } },
    { id: "less-walking", options: { ...base, avoidWalking: true } },
  ];

  const unique = new Map<string, { id: string; path: PathResult; timing: ReturnType<typeof tripTiming>; fare: ReturnType<typeof computeFare> }>();
  for (const search of searches) {
    const path = findPath(fromCode, toCode, search.options);
    if (!path) continue;
    const key = signature(path);
    if (unique.has(key)) continue;
    unique.set(key, {
      id: search.id,
      path,
      timing: tripTiming(path, input.arrivals ?? null, now),
      fare: input.fareData ? computeFare(path, input.fareData, now) : null,
    });
  }

  const all = [...unique.values()].sort((a, b) => a.timing.minutes - b.timing.minutes || a.path.changes - b.path.changes);
  if (all.length === 0) return [];

  const fastest = all[0];
  const fewestChanges = Math.min(...all.map((c) => c.path.changes));
  const leastWalk = Math.min(...all.map((c) => c.path.walkMeters));
  const byPath = new Map(all.map((c, index) => [signature(c.path), { ...c, index }]));

  const material = all.filter((candidate, index) => {
    if (index === 0) return true;
    const key = signature(candidate.path);
    // Keep a candidate only when it wins on a dimension, by a margin a rider
    // would notice. Otherwise it is the same recommendation with more detail.
    const winsChanges = candidate.path.changes < fastest.path.changes;
    const winsWalk = candidate.path.walkMeters <= leastWalk && fastest.path.walkMeters - candidate.path.walkMeters >= (input.materialWalkMeters ?? MATERIAL_WALK_METERS);
    const winsTime = fastest.timing.minutes - candidate.timing.minutes >= (input.materialMinutes ?? MATERIAL_MINUTES);
    return byPath.has(key) && (winsChanges || winsWalk || winsTime);
  });

  return material.map((candidate) => {
    const labels: RouteAlternative["labels"] = [];
    if (signature(candidate.path) === signature(fastest.path)) labels.push("fastest");
    if (candidate.path.changes === fewestChanges && candidate.path.changes < fastest.path.changes) labels.push("fewest-changes");
    if (candidate.path.walkMeters === leastWalk && fastest.path.walkMeters - candidate.path.walkMeters >= (input.materialWalkMeters ?? MATERIAL_WALK_METERS)) {
      labels.push("least-walking");
    }
    const fare = candidate.fare;
    return {
      id: candidate.id,
      path: candidate.path,
      labels,
      minutes: candidate.timing.minutes,
      waitMinutes: candidate.timing.waitMinutes,
      fareTotal: fare ? (fare.complete ? fare.total : null) : null,
      fareComplete: fare?.complete ?? false,
      extraMinutes: candidate.timing.minutes - fastest.timing.minutes,
      fewerChanges: fastest.path.changes - candidate.path.changes,
      lessWalkingMeters: fastest.path.walkMeters - candidate.path.walkMeters,
    };
  });
}
