"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Footprints, TrainFront } from "lucide-react";
import { locate, type GoStep } from "@/lib/go-steps";
import { LINE_COLORS, lineName, readableTextColor } from "@/lib/line-colors";
import { distanceLabel } from "@/lib/nearest-station";
import { stationName, useT } from "@/lib/i18n";

/** One instruction at a time, large enough to read while walking. */
export function GoView({
  steps: planned,
  position,
  onEnd,
}: {
  steps: GoStep[];
  position: { lat: number; lon: number } | null;
  onEnd: () => void;
}) {
  const { lang, t } = useT();
  // Held as planned when Start was pressed: the walk to the station drops out
  // of the plan on arrival, which would renumber the steps under the rider.
  const [steps] = useState(planned);
  const [state, setState] = useState<{ step: number; fix: typeof position }>({ step: 0, fix: null });
  // Each new fix may move the rider forward; a manual tap stands until the next one.
  if (position !== state.fix) {
    setState({ step: locate(steps, state.step, position).step, fix: position });
  }
  const index = Math.min(state.step, steps.length - 1);
  const step = steps[index];
  const next = steps[index + 1];
  const { stopsLeft } = locate([step], 0, position);
  const upcoming = step.kind === "ride" && stopsLeft ? step.stations[step.stations.length - stopsLeft] : null;
  const go = (to: number) => setState({ step: to, fix: position });

  const title = (s: GoStep) =>
    s.kind === "ride"
      ? t.goRide(stationName(s.stations[s.stations.length - 1], lang))
      : s.station
        ? t.goWalkToStation(stationName(s.station, lang))
        : t.goWalkToPlace(s.to ?? "");
  const color = step.kind === "ride" ? LINE_COLORS[step.line] : null;

  return (
    <div className="flex flex-col gap-3 px-4 pb-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">{t.stepOf(index + 1, steps.length)}</p>
        <button
          type="button"
          onClick={onEnd}
          className="min-h-11 rounded-full border border-neutral-300 px-4 text-sm font-semibold dark:border-neutral-700"
        >
          {t.endTrip}
        </button>
      </div>

      <div aria-live="polite" className="flex flex-col gap-2">
        {step.kind === "ride" ? (
          <span
            className="inline-flex items-center gap-2 self-start rounded-lg px-3 py-1.5 text-sm font-semibold"
            style={{ backgroundColor: color!, color: readableTextColor(color!) }}
          >
            <TrainFront size={16} aria-hidden="true" />
            {lineName(step.line, lang)}
          </span>
        ) : (
          <Footprints size={28} aria-hidden="true" className="text-neutral-600 dark:text-neutral-300" />
        )}
        <p className="text-2xl leading-tight font-semibold">{title(step)}</p>
        {step.kind === "ride" ? (
          <>
            <p lang={lang === "th" ? "en" : "th"}>{stationName(step.stations[step.stations.length - 1], lang === "th" ? "en" : "th")}</p>
            {step.toward && (
              <p className="text-base">
                {step.via
                  ? t.boardTowardVia(stationName(step.toward, lang), stationName(step.via, lang))
                  : t.boardToward(stationName(step.toward, lang))}
              </p>
            )}
            <p className="text-4xl font-bold tracking-tight">{stopsLeft === null ? t.stops(step.stations.length - 1) : t.stopsToGo(stopsLeft)}</p>
            {upcoming && <p>{lang === "th" ? "สถานีถัดไป" : "Next stop"} · {stationName(upcoming, lang)}</p>}
            {stopsLeft === null && <p className="text-sm">{lang === "th" ? "ยังระบุตำแหน่งไม่ได้ ตรวจสอบป้ายสถานีแล้วกดถัดไป" : "Position uncertain. Check station signs and use Next to advance."}</p>}
          </>
        ) : (
          <p className="text-base">{distanceLabel(step.meters, lang)}</p>
        )}
      </div>

      {next && (
        <p className="border-t border-neutral-200 pt-2 text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          {t.then_}: {title(next)}
        </p>
      )}

      {/* Pinned to the bottom of the sheet: the one control used while walking. */}
      <div className="sticky bottom-0 z-10 flex gap-2 bg-white py-2 dark:bg-neutral-900">
        <button
          type="button"
          onClick={() => go(index - 1)}
          disabled={index === 0}
          aria-label={t.prevStep}
          className="inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-neutral-300 disabled:opacity-40 dark:border-neutral-700"
        >
          <ChevronLeft size={24} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => (next ? go(index + 1) : onEnd())}
          className="inline-flex h-14 flex-1 items-center justify-center gap-1 rounded-xl bg-blue-700 text-base font-semibold text-white hover:bg-blue-800"
        >
          {next ? t.nextStep : t.endTrip}
          {next && <ChevronRight size={20} aria-hidden="true" />}
        </button>
      </div>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">{t.gpsHint}</p>
    </div>
  );
}
