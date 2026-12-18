import type { Station } from "@/data/stations";
import type { PathResult } from "@/lib/transit-graph";

/**
 * A journey is a list of concrete things the rider can do. The map and the
 * router describe the network; this module describes the rider's next action,
 * which is what the active-journey screen has to show on a crowded platform.
 */
export type JourneyStepKind = "walk" | "wait" | "ride" | "arrive";

export interface JourneyStep {
  id: string;
  kind: JourneyStepKind;
  /** Station shown as the anchor of this step. */
  station: Station;
  /** Station at the other end of a ride or walk, when there is one. */
  to?: Station;
  line: PathResult["legs"][number]["line"];
  /** The platform a rider should look for, as a terminus name. */
  toward?: Station;
  stops?: number;
  /** Scheduled minutes for this step, excluding the wait for the first train. */
  minutes: number;
  walkMeters?: number;
  /** Short instruction, independent of language; the UI translates labels. */
  action: "walk" | "wait" | "board" | "ride" | "alight" | "transfer" | "arrive";
}

export interface JourneyPlan {
  signature: string;
  steps: JourneyStep[];
  /** In-system minutes plus the first wait when known. */
  minutes: number;
}

export type ProgressSource = "manual" | "elapsed" | "location";

export interface JourneyProgress {
  stepIndex: number;
  source: ProgressSource;
  /** 0..1 within the current step; never presented as GPS precision. */
  fraction: number;
}

const cleanName = (s: Station) => s.code;

/**
 * Turns router legs into rider steps. A ride leg is grouped into one step per
 * service, because "ride 7 stops to Siam" is one instruction, not seven.
 */
export function buildJourneyPlan(path: PathResult, totalMinutes = path.minutes): JourneyPlan {
  const legs = path.legs;
  const steps: JourneyStep[] = [];
  const rides: { step: JourneyStep; stops: number }[] = [];
  let i = 0;

  // The first leg is the start node itself. Walks and rides after it become
  // actions; every boarding point also gets an explicit wait instruction.
  while (i < legs.length) {
    const leg = legs[i];
    if (i === 0) {
      i++;
      continue;
    }

    if (leg.mode === "walk") {
      const from = legs[i - 1]?.station ?? leg.station;
      const minutes = Math.max(1, Math.round(leg.walkMeters ? leg.walkMeters / 75 + 3 : 1));
      steps.push({
        id: `step-${steps.length}`,
        kind: "walk",
        action: "walk",
        station: from,
        to: leg.station,
        line: null,
        minutes,
        walkMeters: leg.walkMeters,
      });
      i++;
      continue;
    }

    if (leg.mode === "ride" && leg.line && leg.service) {
      const from = legs[i - 1] ?? leg;
      const service = leg.service;
      let j = i;
      let stops = 0;
      while (j < legs.length && legs[j].mode === "ride" && legs[j].service === service) {
        stops++;
        j++;
      }
      const to = legs[j - 1].station;

      // The wait belongs to the point where this service is boarded.
      const toward = from.boardToward ?? leg.boardToward;
      const waitStep: JourneyStep = {
        id: `step-${steps.length}`,
        kind: "wait",
        action: "wait",
        station: from.station,
        line: leg.line,
        toward,
        minutes: 0,
      };
      steps.push(waitStep);
      // Ride time is allocated across services by stop share after the walk
      // and first-wait parts are known; see below. (PathResult has no per-leg
      // minutes, only the total, so inventing a per-hop figure here would make
      // the first ride absorb every later ride's time.)
      const rideStep: JourneyStep = {
        id: `step-${steps.length}`,
        kind: "ride",
        action: "ride",
        station: from.station,
        to,
        line: leg.line,
        toward,
        stops,
        minutes: 0,
      };
      steps.push(rideStep);
      rides.push({ step: rideStep, stops });
      i = j;
      continue;
    }

    i++;
  }

  // PathResult carries system minutes (walk + rides + change penalties) as a
  // single number. Walk legs are exact, so allocate the remainder across the
  // ride groups by stops. The only extra time a door-to-door total adds is
  // the wait for the first train; put that on the first wait step.
  const walkMinutes = steps.reduce((n, s) => n + (s.kind === "walk" ? s.minutes : 0), 0);
  const rideMinutes = Math.max(0, path.minutes - walkMinutes);
  const totalStops = rides.reduce((n, r) => n + r.stops, 0);
  if (totalStops > 0) {
    let allocated = 0;
    rides.forEach((r, index) => {
      if (index === rides.length - 1) r.step.minutes = Math.max(1, rideMinutes - allocated);
      else {
        r.step.minutes = Math.max(1, Math.round((rideMinutes * r.stops) / totalStops));
        allocated += r.step.minutes;
      }
    });
  }
  const extraWait = Math.max(0, Math.round(totalMinutes - path.minutes));
  const firstWait = steps.find((s) => s.kind === "wait");
  if (firstWait) firstWait.minutes = extraWait;

  const destination = legs[legs.length - 1]?.station;
  if (destination) {
    steps.push({
      id: `step-${steps.length}`,
      kind: "arrive",
      action: "arrive",
      station: destination,
      line: null,
      minutes: 0,
    });
  }
  if (steps.length === 0 && destination) {
    steps.push({
      id: "step-0",
      kind: "arrive",
      action: "arrive",
      station: destination,
      line: null,
      minutes: 0,
    });
  }

  const signature = legs
    .map((l) => `${cleanName(l.station)}:${l.mode}:${l.service ?? ""}:${l.walkMeters ?? ""}`)
    .join("|");

  return { signature, steps, minutes: Math.max(1, Math.round(totalMinutes)) };
}

/**
 * Estimates where a rider should be from elapsed time. This is a *guess shown
 * as a guess*: only a manual confirmation (or a future verified location
 * match) can promote progress to confirmed. It never skips past the final
 * arrival solely because the clock ran out.
 */
export function estimateJourneyProgress(
  plan: JourneyPlan,
  startedAt: number,
  now: number,
  manualStep?: number,
): JourneyProgress {
  if (manualStep !== undefined) {
    return {
      stepIndex: clamp(manualStep, 0, plan.steps.length - 1),
      source: "manual",
      fraction: 0,
    };
  }

  const elapsed = Math.max(0, now - startedAt) / 60_000;
  const travelBudget = Math.max(1, plan.steps.reduce((n, s) => n + s.minutes, 0));
  let remaining = Math.min(elapsed, travelBudget);
  let index = 0;

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i];
    if (remaining < step.minutes || i === plan.steps.length - 1) {
      index = i;
      const fraction = step.minutes > 0 ? clamp(remaining / step.minutes, 0, 1) : 0;
      return { stepIndex: index, source: "elapsed", fraction };
    }
    remaining -= step.minutes;
  }

  return { stepIndex: plan.steps.length - 1, source: "elapsed", fraction: 1 };
}

/** Only explicit rider actions are confident enough to advance the step. */
export function confirmJourneyStep(plan: JourneyPlan, stepIndex: number): JourneyProgress {
  return {
    stepIndex: clamp(stepIndex, 0, plan.steps.length - 1),
    source: "manual",
    fraction: 0,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
