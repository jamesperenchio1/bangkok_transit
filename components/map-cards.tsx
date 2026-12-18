"use client";

import Link from "next/link";
import { shownCode, stationPath, type Station } from "@/data/stations";
import { StationActions } from "@/components/StationActions";
import { StationFacts } from "@/components/StationFacts";
import { ReportIssue } from "@/components/ReportIssue";
import { readableTextColor } from "@/lib/line-colors";
import { LineChips } from "@/components/LineChips";
import { stationName, useT } from "@/lib/i18n";
import { stationLineColor } from "@/lib/map-data";
import type { Place } from "@/lib/google-places";
import type { PathOptions } from "@/lib/transit-graph";
import type { TrainDescription } from "@/lib/train-model";

/**
 * The cards both maps open - a station, a picked place, a live train. They are
 * plain React with no map library in sight; MapLibre mounts them in a Popup
 * and Google in an InfoWindow, each as its own React root (which is why the
 * language lives in a Zustand store and not in context).
 */

export interface CardRouteState {
  startCode: string | null;
  destinationCode: string | null;
  /** Compared when a place card decides which station to route through. */
  pathOptions?: PathOptions;
  /** A place card passes its place along, so the route ends with the walk to it. */
  onSetStart: (station: Station, place?: Place) => void;
  onSetDestination: (station: Station, place?: Place) => void;
}

// Its own component so the name re-renders when the language changes - a card
// is a separate React root that only re-renders on demand otherwise.
function CardStationName({ station }: { station: Station }) {
  const { lang } = useT();
  return (
    <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
      {stationName(station, lang)}
    </span>
  );
}

export function StationCard({ station, ...route }: { station: Station } & CardRouteState) {
  const color = stationLineColor(station);
  const { t, lang } = useT();
  return (
    <div className="flex flex-col gap-2 py-0.5">
      <div className="flex items-center gap-2">
        <span
          className="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold"
          style={{ backgroundColor: color, color: readableTextColor(color) }}
        >
          {shownCode(station)}
        </span>
        <CardStationName station={station} />
      </div>
      {station.lines.length > 1 ? <LineChips lines={station.lines} lang={lang} /> : null}
      <StationFacts
        exits={station.exits}
        landmark={station.landmark}
        labels={{ exits: t.exits, landmark: t.landmarkNear }}
      />
      <Link
        href={stationPath(station)}
        className="self-start text-[11px] font-medium text-green-800 underline underline-offset-2 dark:text-green-400"
      >
        {t.stationPage}
      </Link>
      <StationActions station={station} {...route} />
      <ReportIssue
        trigger="link"
        initialCategory="station"
        context={{ focusStationCode: station.code, lang }}
        label={t.reportContextual}
      />
    </div>
  );
}

/** A live train: its number, where it is heading and the next stop. The text comes from lib/train-model.ts. */
export function TrainCard({ trainNo, text }: { trainNo: string; text: TrainDescription }) {
  return (
    <div className="flex flex-col gap-0.5 py-0.5">
      <div className="flex items-center gap-2">
        {/* Neutral, like the train itself: the line is already clear from the track it's on. */}
        <span className="shrink-0 rounded bg-neutral-800 px-1.5 py-0.5 text-xs font-semibold text-white dark:bg-neutral-200 dark:text-neutral-900">
          {trainNo}
        </span>
        <span className="text-sm font-semibold">{text.title}</span>
      </div>
      <div className="text-sm">{text.toward}</div>
      {text.next && <div className="text-xs text-neutral-600 dark:text-neutral-300">{text.next}</div>}
    </div>
  );
}
