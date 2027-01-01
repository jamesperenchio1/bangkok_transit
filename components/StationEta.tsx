"use client";

import { useSettingsStore } from "@/lib/settings-store";
import { useArrivals, useStationSchedule } from "@/lib/use-arrivals";
import { arrivalView, stationServicePhase, type ArrivalsView, type ViewPlatform } from "@/lib/arrivals-view";
import { clockOf, directionLabel, minutesLabel, updatedAgoLabel } from "@/lib/format-eta";
// The published timetable, used when there is no live reading to describe.
import { headwayLabel, scheduleNow } from "@/lib/bts-schedule";
import type { Station } from "@/data/stations";
import { useT } from "@/lib/i18n";

function PlatformTimes({
  platform,
  mixedCarriedFrom,
  now,
}: {
  platform: ViewPlatform;
  mixedCarriedFrom: boolean;
  now: number;
}) {
  const { lang, t } = useT();
  return (
    <div className="min-w-0">
      <p className="truncate text-xs font-medium text-neutral-600 dark:text-neutral-300">
        → {directionLabel(platform.direction, lang)}
      </p>
      {mixedCarriedFrom && platform.carriedFrom ? (
        // Directions this old differ from each other: say so per direction.
        // When they share one age it is shown once, under the grid.
        <p className="text-[11px] leading-tight text-amber-800 dark:text-amber-300">
          {t.asOf(updatedAgoLabel(platform.carriedFrom, now, t))}
        </p>
      ) : null}
      <ul className="mt-0.5 flex flex-col">
        {platform.trains.map((train) => {
          const soon = train.left !== null && train.left <= 1;
          return (
            <li key={train.key} className="flex items-baseline gap-1.5 leading-snug">
              <span
                className={`text-sm font-semibold tabular-nums ${
                  soon ? "text-green-700 dark:text-green-400" : "text-neutral-900 dark:text-white"
                }`}
              >
                {minutesLabel(train.left, t)}
              </span>
              {train.clock ? (
                <span className="text-xs tabular-nums text-neutral-600 dark:text-neutral-300">{train.clock}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Live arrivals for the station card. Everything that decides *what* to say
 * lives in lib/arrivals-view (shared with the station page); this file only
 * decides how it looks. Renders from the shared store, so there is never a
 * spinner or a late pop-in.
 */
export function StationEta({ station }: { station: Station }) {
  const { data, live, settled, now, upstreamDown, offline } = useArrivals(station.hasLiveArrivals ? station.code : null);
  const { lang, t } = useT();
  const { showLiveTimes, upcomingCount: count } = useSettingsStore((s) => s.settings);
  const schedule = useStationSchedule(station.hasLiveArrivals ? station.code : null);
  const scheduled = (() => {
    const service = scheduleNow(schedule, now);
    if (!service) return null;
    return service.kind === "service"
      ? t.scheduledEvery(headwayLabel(service.every))
      : t.scheduledHours(service.first, service.last);
  })();

  if (!showLiveTimes) return null;
  if (!station.hasLiveArrivals) {
    return <p className="text-xs text-neutral-500 dark:text-neutral-400">{t.noLiveDataLine}</p>;
  }
  if (!data) {
    // Before the first response: still loading. After it: nothing recent
    // enough to show for this station at all (cold start still filling in,
    // or the phone has been offline past the drop point). Overnight the
    // timetable answers instead of "unavailable": the poller does not run
    // between 01:15 and 04:45, so there is nothing to be wrong with.
    const phase = stationServicePhase(station.lines.map((line) => line.line), now);
    const asleep = phase.status === "running" ? null : phase.first;
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {!settled
            ? t.checkingTimes
            : asleep
              ? phase.status === "ended"
                ? t.serviceEnded(asleep)
                : t.serviceNotStarted(asleep)
              : offline
                ? t.offlineTimes
                : upstreamDown
                  ? t.sourceDown
                  : t.timesUnavailable}
        </p>
        {scheduled ? (
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{scheduled}</p>
        ) : null}
      </div>
    );
  }

  const view = arrivalView({
    data,
    lines: station.lines.map((line) => line.line),
    now,
    lang,
    count,
    settled,
    offline,
    upstreamDown,
    live,
  });

  // Last-known data stays up (times counted down) when updates stall; this
  // line says how old it is rather than hiding it. "Last known" rather than
  // anything about reconnecting: the stall can be upstream, not this phone.
  const updated = (at: string) => (
    <p
      className={`text-[11px] ${
        live ? "text-neutral-500 dark:text-neutral-400" : "text-amber-800 dark:text-amber-300"
      }`}
    >
      BTS · {t.updated(updatedAgoLabel(at, now, t))}
      {live ? "" : ` · ${offline ? t.offlineShort : upstreamDown ? t.sourceDownShort : t.lastKnown}`}
    </p>
  );

  if (view.kind === "pending") {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-400">
        {view.reason === "checking"
          ? t.checkingTimes
          : view.reason === "offline"
            ? t.offlineTimes
            : view.reason === "down"
              ? t.sourceDown
              : t.timesUnavailable}
      </p>
    );
  }

  if (view.kind === "notRunning") {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{t.notRunning(view.next)}</p>
        {updated(view.updatedAt)}
      </div>
    );
  }

  if (view.kind === "outsideService") {
    // The upstream keeps reporting "active" overnight and returns the next
    // service day's first trains with 90+ minute ETAs; the timetable is the
    // honest answer there. Each direction still names its first train, so the
    // message and the times beside it can't contradict each other.
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {view.status === "ended" ? t.serviceEnded(view.first) : t.serviceNotStarted(view.first)}
        </p>
        {view.directions.length > 0 ? (
          <div className="grid grid-cols-2 gap-3">
            {view.directions.map((direction) => (
              <div key={direction.platform} className="min-w-0">
                <p className="truncate text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  → {directionLabel(direction.direction, lang)}
                </p>
                {direction.firstClock ? (
                  <p className="text-xs tabular-nums text-neutral-700 dark:text-neutral-200">
                    {t.firstTrain} {direction.firstClock}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
        {updated(view.updatedAt)}
      </div>
    );
  }

  if (view.kind === "paused") {
    // The countdowns are spent, but that is not "no times": we know when the
    // feed last spoke. Say that, and let the timetable answer the rest - the
    // card never falls back to "unavailable" while it holds a real reading.
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-amber-800 dark:text-amber-300">{t.timesPaused(clockOf(view.since, lang))}</p>
        {scheduled ? (
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{scheduled}</p>
        ) : null}
        {updated(view.updatedAt)}
      </div>
    );
  }

  if (view.kind === "noArrivals") {
    // Every listed train has already left by the countdown (or none were
    // listed): nothing useful to show until the next update lands.
    return (
      <div className="flex flex-col gap-1">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {view.live ? t.noArrivals : t.waitingTimes}
        </p>
        {scheduled ? (
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{scheduled}</p>
        ) : null}
        {updated(view.updatedAt)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      {view.carriedFrom ? (
        // These trains come from an older reading than the rest of the card:
        // still the best we know, so shown - with how old they really are.
        <p className="text-[11px] leading-tight text-amber-800 dark:text-amber-300">
          {t.asOf(updatedAgoLabel(view.carriedFrom, now, t))}
        </p>
      ) : null}
      {view.nearEnd ? (
        <p className="text-[11px] leading-tight text-amber-800 dark:text-amber-300">
          {t.lastTrainsSoon(view.nearEnd)}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        {view.platforms.map((platform) => (
          <PlatformTimes
            key={platform.platform}
            platform={platform}
            mixedCarriedFrom={view.mixedCarriedFrom}
            now={now}
          />
        ))}
      </div>
      {updated(view.updatedAt)}
    </div>
  );
}

/** Re-exported for callers that only need the shape (keeps the view model single-sourced). */
export type { ArrivalsView };
