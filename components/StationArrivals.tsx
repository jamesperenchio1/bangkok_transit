"use client";

import { useEffect } from "react";
import type { Station } from "@/data/stations";
import { startArrivalsPolling } from "@/lib/arrivals-store";
import { arrivalView, stationServicePhase } from "@/lib/arrivals-view";
import { clockOf, directionLabel, minutesLabel, updatedAgoLabel } from "@/lib/format-eta";
import { useT } from "@/lib/i18n";
// The published timetable, used when there is no live reading to describe.
import { headwayLabel, scheduleNow } from "@/lib/bts-schedule";
import { useSettingsStore } from "@/lib/settings-store";
import { useArrivals, useStationSchedule } from "@/lib/use-arrivals";

/**
 * Live BTS arrivals on a station page. There is no per-page fetch: the widget
 * starts the one shared poll (idempotent, the map does the same) and then
 * reads the CDN-cached arrivals document through the store, so a page view
 * never reaches the arrivals upstream. The page is static, so this is the only
 * part that hydrates; before the first reading it says it is checking.
 *
 * What it says comes from lib/arrivals-view, the same model as the station
 * card - only the layout differs (a page has room for a vertical list).
 */
export function StationArrivals({ station }: { station: Station }) {
  // Effects do not run during static export, so the server HTML is just the
  // "checking" line; the first poll starts after hydration.
  useEffect(() => {
    startArrivalsPolling();
  }, []);

  const { data, live, settled, now, upstreamDown, offline } = useArrivals(
    station.hasLiveArrivals ? station.code : null,
  );
  const { t, lang } = useT();
  const { showLiveTimes, upcomingCount } = useSettingsStore((s) => s.settings);
  // The published timetable, for the moments the live feed has nothing to
  // show: between trains, before the first one, or while the feed is down.
  const schedule = useStationSchedule(station.hasLiveArrivals ? station.code : null);
  const scheduled = (() => {
    const service = scheduleNow(schedule, now);
    if (!service) return null;
    return service.kind === "service"
      ? t.scheduledEvery(headwayLabel(service.every))
      : t.scheduledHours(service.first, service.last);
  })();

  if (!station.hasLiveArrivals || !showLiveTimes) return null;

  const heading = <h2 className="mt-8 text-xl font-semibold">{t.liveArrivals}</h2>;

  if (!data) {
    // Nothing to show yet, or nothing recent enough. Overnight the timetable
    // answers: the poller stops between 01:15 and 04:45, so "unavailable"
    // would blame a feed that is simply not being asked.
    const phase = stationServicePhase(station.lines.map((line) => line.line), now);
    const asleep = phase.status === "running" ? null : phase.first;
    return (
      <section>
        {heading}
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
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
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{scheduled}</p>
        ) : null}
      </section>
    );
  }

  const view = arrivalView({
    data,
    lines: station.lines.map((line) => line.line),
    now,
    lang,
    count: upcomingCount,
    settled,
    offline,
    upstreamDown,
    live,
  });

  // Last-known data stays up, counted down, with its age in amber: hiding it
  // would leave the page claiming nothing is known when something is.
  const updated = (at: string) => (
    <p
      className={`mt-2 text-xs ${
        live ? "text-neutral-600 dark:text-neutral-400" : "text-amber-800 dark:text-amber-300"
      }`}
    >
      BTS · {t.updated(updatedAgoLabel(at, now, t))}
      {live ? "" : ` · ${offline ? t.offlineShort : upstreamDown ? t.sourceDownShort : t.lastKnown}`}
    </p>
  );

  if (view.kind === "pending") return null;

  if (view.kind === "notRunning") {
    return (
      <section>
        {heading}
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{t.notRunning(view.next)}</p>
        {updated(view.updatedAt)}
      </section>
    );
  }

  if (view.kind === "outsideService") {
    // The upstream keeps reporting "active" overnight with the next service
    // day's trains (90+ minute ETAs). Counting those down would contradict
    // the service hours printed just above, so name the first train instead.
    return (
      <section>
        {heading}
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
          {view.status === "ended" ? t.serviceEnded(view.first) : t.serviceNotStarted(view.first)}
        </p>
        {view.directions.length > 0 ? (
          <ul className="mt-2 flex flex-col gap-1">
            {view.directions.map((direction) => (
              <li key={direction.platform} className="flex items-baseline gap-2 text-sm">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 translate-y-0.5 rounded-full"
                  style={{ backgroundColor: direction.lineColor }}
                />
                <span className="min-w-0 truncate">→ {directionLabel(direction.direction, lang)}</span>
                {direction.firstClock ? (
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                    {t.firstTrain} {direction.firstClock}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {updated(view.updatedAt)}
      </section>
    );
  }

  if (view.kind === "paused") {
    // The feed went quiet long enough that its countdowns are spent. That is
    // not "no live data": name when it last spoke, keep the timetable, and
    // never claim the times are unavailable while a reading exists.
    return (
      <section>
        {heading}
        <p className="mt-2 text-sm text-amber-800 dark:text-amber-300">{t.timesPaused(clockOf(view.since, lang))}</p>
        {scheduled ? (
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{scheduled}</p>
        ) : null}
        {updated(view.updatedAt)}
      </section>
    );
  }

  return (
    <section>
      {heading}
      {view.kind === "noArrivals" ? (
        <>
          <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
            {view.live ? t.noArrivals : t.waitingTimes}
          </p>
          {scheduled ? (
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{scheduled}</p>
          ) : null}
        </>
      ) : (
        <>
          {view.carriedFrom ? (
            // These trains come from an older reading than the rest of the
            // page: still the best we know, shown with how old they really are.
            <p className="mt-2 text-xs leading-tight text-amber-800 dark:text-amber-300">
              {t.asOf(updatedAgoLabel(view.carriedFrom, now, t))}
            </p>
          ) : null}
          {view.nearEnd ? (
            <p className="mt-2 text-xs leading-tight text-amber-800 dark:text-amber-300">
              {t.lastTrainsSoon(view.nearEnd)}
            </p>
          ) : null}
          <ul className="mt-2 flex flex-col gap-3">
            {view.platforms.map((platform) => (
              <li key={platform.platform}>
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: platform.lineColor }}
                  />
                  <span lang={lang}>→ {directionLabel(platform.direction, lang)}</span>
                </p>
                {view.mixedCarriedFrom && platform.carriedFrom ? (
                  <p className="pl-4 text-[11px] leading-tight text-amber-800 dark:text-amber-300">
                    {t.asOf(updatedAgoLabel(platform.carriedFrom, now, t))}
                  </p>
                ) : null}
                <ul className="mt-0.5 flex flex-col gap-0.5 pl-4">
                  {platform.trains.map((train) => {
                    const soon = train.left !== null && train.left <= 1;
                    return (
                      <li key={train.key} className="flex items-baseline gap-2 text-sm">
                        <span
                          className={`w-14 shrink-0 font-semibold tabular-nums ${
                            soon ? "text-green-700 dark:text-green-400" : ""
                          }`}
                        >
                          {minutesLabel(train.left, t)}
                        </span>
                        {train.clock ? (
                          <span className="shrink-0 text-xs tabular-nums text-neutral-600 dark:text-neutral-400">
                            {train.clock}
                          </span>
                        ) : null}
                        {train.destination ? (
                          // Upstream sends both languages in one string; show
                          // the one the page is in, not "เคหะฯ | Kheha".
                          <span className="min-w-0 truncate text-xs text-neutral-600 dark:text-neutral-400">
                            {directionLabel(train.destination, lang)}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
      {updated(view.updatedAt)}
    </section>
  );
}
