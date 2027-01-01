"use client";

import type { Station } from "@/data/stations";
import { StationEta } from "@/components/StationEta";
import { stationName, useT } from "@/lib/i18n";

export interface StationActionsProps {
  station: Station;
  startCode: string | null;
  destinationCode: string | null;
  onSetStart: (station: Station) => void;
  onSetDestination: (station: Station) => void;
}

export function StationActions({
  station,
  startCode,
  destinationCode,
  onSetStart,
  onSetDestination,
}: StationActionsProps) {
  const isStart = station.code === startCode;
  const isDestination = station.code === destinationCode;
  const { lang, t } = useT();

  return (
    <div className="flex flex-col gap-1.5">
      <StationEta station={station} />
      <div className="flex gap-2">
        <button
          onClick={() => onSetStart(station)}
          aria-label={t.startStationLabel(stationName(station, lang))}
          className="min-h-11 flex-1 rounded-xl bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-950 px-3 py-1.5 text-sm font-semibold text-white hover:bg-neutral-700"
        >
          {isStart ? `${t.start} ✓` : t.start}
        </button>
        <button
          onClick={() => onSetDestination(station)}
          aria-label={t.destinationStationLabel(stationName(station, lang))}
          className="min-h-11 flex-1 rounded-xl border border-neutral-400 bg-white px-3 py-1.5 text-sm font-semibold text-neutral-900 hover:bg-neutral-100 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
        >
          {isDestination ? `${t.destination} ✓` : t.destination}
        </button>
      </div>
    </div>
  );
}
