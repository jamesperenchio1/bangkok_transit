"use client";

import { useState } from "react";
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
  // The card lingers a beat after a choice (the map closes it) so the tap is
  // acknowledged on the button itself rather than the card just vanishing.
  const [picked, setPicked] = useState<{ code: string; kind: "start" | "destination" } | null>(null);
  // Tied to the station so a persistent sheet showing another stop starts clean.
  const pickedKind = picked?.code === station.code ? picked.kind : null;

  return (
    <div className="flex flex-col gap-1.5">
      <StationEta station={station} />
      <div className="flex gap-2 pt-0.5">
        {/* Going somewhere is what most taps mean, so it leads and is larger. */}
        <button
          onClick={() => {
            setPicked({ code: station.code, kind: "destination" });
            onSetDestination(station);
          }}
          aria-label={t.destinationStationLabel(stationName(station, lang))}
          className="min-h-12 flex-[1.4] rounded-xl bg-neutral-900 dark:bg-neutral-100 dark:text-neutral-900 px-4 py-2 text-sm font-semibold text-white hover:opacity-80"
        >
          {isDestination || pickedKind === "destination" ? `${t.goHere} ✓` : t.goHere}
        </button>
        <button
          onClick={() => {
            setPicked({ code: station.code, kind: "start" });
            onSetStart(station);
          }}
          aria-label={t.startStationLabel(stationName(station, lang))}
          className="min-h-12 flex-1 rounded-xl border-2 border-neutral-400 bg-white px-3 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-100 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
        >
          {isStart || pickedKind === "start" ? `${t.startHere} ✓` : t.startHere}
        </button>
      </div>
    </div>
  );
}
