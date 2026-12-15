import type { Lang } from "@/lib/i18n";
import type { Strings } from "@/lib/i18n-strings";
import { stationName } from "@/lib/i18n";
import { distanceLabel } from "@/lib/nearest-station";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import type { JourneyPlan, JourneyStep } from "@/lib/journey-progress";
import type { Endpoint } from "./types";
import { endpointName } from "./types";
import type { V2Strings } from "./strings";

export type StepIcon = "walk" | "board" | "ride" | "transfer" | "alight";

export interface StepDescription {
  kindLabel: string;
  title: string;
  detail: string;
  line: JourneyStep["line"];
  lineColor: string | null;
  icon: StepIcon;
}

/**
 * Human wording for one step from lib/journey-progress's buildJourneyPlan.
 * The step model decides what the rider does; this module only turns that
 * into localised copy (and folds in the access walk for a place endpoint).
 */
export function describeStep(
  step: JourneyStep,
  plan: JourneyPlan,
  index: number,
  lang: Lang,
  t: Strings,
  s: V2Strings,
  from: Endpoint,
  to: Endpoint,
  firstWaitMinutes: number | null = null,
): StepDescription {
  const color = step.line ? LINE_COLORS[step.line] : null;
  const lineLabel = step.line ? lineName(step.line, lang) : "";

  if (step.action === "walk") {
    const isAccessStart = step.id === "access-start";
    const isAccessEnd = step.id === "access-end";
    const meters = step.walkMeters ?? 0;
    const distance = distanceLabel(meters, lang);
    const minutes = Math.max(1, Math.round(step.minutes));
    let target: string;
    if (isAccessStart && from.kind === "place") target = stationName(step.station, lang);
    else if (isAccessEnd && to.kind === "place") target = endpointName(to, lang);
    else target = stationName(step.to ?? step.station, lang);
    const detail = isAccessStart || isAccessEnd
      ? `${distance} · ${t.aboutMinutes(minutes)}`
      : `${t.walked(distance)} · ${t.aboutMinutes(minutes)}`;
    return {
      kindLabel: s.walkStep,
      title: t.walkTo(target),
      detail,
      line: null,
      lineColor: null,
      icon: "walk",
    };
  }

  if (step.action === "wait") {
    let previousRide: JourneyStep | null = null;
    for (let i = index - 1; i >= 0; i--) {
      const previous = plan.steps[i];
      if (previous.action === "ride") {
        previousRide = previous;
        break;
      }
      if (previous.action === "wait") break;
    }
    const isTransfer = !!previousRide && previousRide.line !== step.line;
    const toward = step.toward ? stationName(step.toward, lang) : "";
    const firstWait = plan.steps.findIndex((candidate) => candidate.action === "wait") === index;
    const waitNote = firstWait && firstWaitMinutes !== null ? s.scheduledWait(firstWaitMinutes) : "";

    if (isTransfer) {
      const station = stationName(step.station, lang);
      return {
        kindLabel: s.stepKindTransfer,
        title: t.changeLineTo(lineLabel),
        detail: [s.transferAt(station), toward ? t.boardToward(toward) : ""].filter(Boolean).join(" · "),
        line: step.line,
        lineColor: color,
        icon: "transfer",
      };
    }
    return {
      kindLabel: s.stepKindBoard,
      title: toward ? t.boardToward(toward) : t.boardHere,
      detail: [lineLabel, waitNote].filter(Boolean).join(" · "),
      line: step.line,
      lineColor: color,
      icon: "board",
    };
  }

  if (step.action === "ride") {
    const target = step.to ?? step.station;
    return {
      kindLabel: s.stepKindRide,
      title: s.rideStops(step.stops ?? 0, stationName(target, lang)),
      detail: [lineLabel, t.aboutMinutes(Math.max(1, Math.round(step.minutes)))].filter(Boolean).join(" · "),
      line: step.line,
      lineColor: color,
      icon: "ride",
    };
  }

  // arrive
  if (to.kind === "place") {
    return {
      kindLabel: s.stepKindArrive,
      title: s.arriveAt(to.place.name),
      detail: "",
      line: null,
      lineColor: null,
      icon: "alight",
    };
  }
  return {
    kindLabel: s.stepKindAlight,
    title: s.alightAt(stationName(step.station, lang)),
    detail: "",
    line: null,
    lineColor: null,
    icon: "alight",
  };
}
