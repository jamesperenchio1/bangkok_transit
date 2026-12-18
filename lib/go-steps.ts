import type { LineKey, Station } from "@/data/stations";
import { haversineMeters } from "@/lib/line-geometry";
import type { PathResult } from "@/lib/transit-graph";

/**
 * A route as the handful of things the rider does, one at a time: walk, ride,
 * walk, ride, walk. "Ride" covers every stop on one train, because "get off at
 * Siam, 5 stops" is one instruction, not five.
 */
export type GoStep =
  | { kind: "walk"; to: string | null; station: Station | null; meters: number; target: { lat: number; lon: number } }
  | { kind: "ride"; line: LineKey; stations: Station[]; toward?: Station; via?: Station };

export interface GoWalk {
  meters: number;
  to: { lat: number; lon: number };
  name: string;
}

export function goSteps(path: PathResult, firstWalk?: GoWalk | null, finalWalk?: GoWalk | null): GoStep[] {
  const steps: GoStep[] = [];
  if (firstWalk) steps.push({ kind: "walk", to: null, station: path.legs[0].station, meters: firstWalk.meters, target: firstWalk.to });
  path.legs.forEach((leg, i) => {
    if (leg.mode === "walk") {
      steps.push({ kind: "walk", to: null, station: leg.station, meters: leg.walkMeters ?? 0, target: leg.station });
    } else if (leg.mode === "ride" && leg.line) {
      const previous = path.legs[i - 1];
      const last = steps[steps.length - 1];
      if (previous.mode === "ride" && previous.service === leg.service && last?.kind === "ride") {
        last.stations.push(leg.station);
      } else {
        steps.push({ kind: "ride", line: leg.line, stations: [previous.station, leg.station], toward: previous.boardToward, via: previous.boardVia });
      }
    }
  });
  if (finalWalk) steps.push({ kind: "walk", to: finalWalk.name, station: null, meters: finalWalk.meters, target: finalWalk.to });
  return steps;
}

/** How near a station a fix has to be to say the rider is there. */
const AT_STATION_METERS = 350;

export interface GoPosition {
  step: number;
  /** Stops still to ride in a "ride" step, or null when the position doesn't say. */
  stopsLeft: number | null;
}

/**
 * Where the fix says the rider is, never going backwards from `from`: GPS is
 * poor underground and a stale fix must not undo a step the rider confirmed.
 * Arriving at a ride's last station (or a walk's end) moves to the next step.
 */
export function locate(steps: GoStep[], from: number, position: { lat: number; lon: number } | null): GoPosition {
  let step = Math.min(Math.max(0, from), steps.length - 1);
  if (!position) return { step, stopsLeft: null };
  const near = (p: { lat: number; lon: number }) => haversineMeters([p.lat, p.lon], [position.lat, position.lon]);
  const current = steps[step];
  const last = step === steps.length - 1;
  if (current.kind === "walk") {
    return { step: !last && near(current.target) <= 80 ? step + 1 : step, stopsLeft: null };
  }
  let at = -1;
  let best = AT_STATION_METERS;
  current.stations.forEach((s, i) => {
    const d = near(s);
    if (d < best) [at, best] = [i, d];
  });
  if (at < 0) return { step, stopsLeft: null };
  const stopsLeft = current.stations.length - 1 - at;
  if (stopsLeft === 0 && !last) step += 1;
  return { step, stopsLeft: stopsLeft === 0 ? 0 : stopsLeft };
}
