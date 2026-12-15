"use client";

import { useEffect } from "react";
import type { Station } from "@/data/stations";
import { startArrivalsPolling } from "@/lib/arrivals-store";
import { arrivalView, stationServicePhase } from "@/lib/arrivals-view";
import { headwayLabel, scheduleNow } from "@/lib/bts-schedule";
import { clockOf, directionLabel, minutesLabel, updatedAgoLabel } from "@/lib/format-eta";
import { useT } from "@/lib/i18n";
import { useSettingsStore } from "@/lib/settings-store";
import { stringsFor } from "./strings";
import { useArrivals, useStationSchedule } from "@/lib/use-arrivals";

/**
 * Live BTS times for the V2 station card. The model comes from
 * lib/arrivals-view (same as the classic card and the station pages), so the
 * two apps cannot disagree about freshness, service hours or direction.
 * Opening a BTS card starts the one shared polling loop; other lines never
 * pretend to have live data.
 */
export function StationLive({ station }: { station: Station }) {
  const { lang, t } = useT();
  const s = stringsFor(lang);
  const { showLiveTimes, upcomingCount: count } = useSettingsStore((s) => s.settings);
  const { data, live, settled, now, upstreamDown, offline } = useArrivals(
    station.hasLiveArrivals ? station.code : null,
  );
  const schedule = useStationSchedule(station.hasLiveArrivals ? station.code : null);

  useEffect(() => {
    if (station.hasLiveArrivals && showLiveTimes) startArrivalsPolling();
  }, [station.hasLiveArrivals, showLiveTimes]);

  if (!showLiveTimes) return null;
  if (!station.hasLiveArrivals) {
    return <p className="v2-live-note">{t.noLiveDataLine}</p>;
  }

  const scheduled = (() => {
    const service = scheduleNow(schedule, now);
    if (!service) return null;
    return service.kind === "service"
      ? t.scheduledEvery(headwayLabel(service.every))
      : t.scheduledHours(service.first, service.last);
  })();

  const updated = (at: string) => (
    <p className={`v2-live-updated ${live ? "" : "is-old"}`}>
      {t.updated(updatedAgoLabel(at, now, t))}
      {live ? "" : ` · ${offline ? t.offlineShort : upstreamDown ? t.sourceDownShort : t.lastKnown}`}
    </p>
  );

  const heading = (
    <div className="v2-live-head">
      <h3 className="v2-live-title">{t.liveArrivals}</h3>
      {data && live ? <span className="v2-live-pill">{s.liveLabel}</span> : null}
    </div>
  );

  if (!data) {
    const phase = stationServicePhase(
      station.lines.map((line) => line.line),
      now,
    );
    const asleep = phase.status === "running" ? null : phase.first;
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note">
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
        {scheduled ? <p className="v2-live-updated">{scheduled}</p> : null}
      </section>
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

  if (view.kind === "pending") {
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note">
          {view.reason === "checking"
            ? t.checkingTimes
            : view.reason === "offline"
              ? t.offlineTimes
              : view.reason === "down"
                ? t.sourceDown
                : t.timesUnavailable}
        </p>
      </section>
    );
  }

  if (view.kind === "notRunning") {
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note">{t.notRunning(view.next)}</p>
        {updated(view.updatedAt)}
      </section>
    );
  }

  if (view.kind === "outsideService") {
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note">
          {view.status === "ended" ? t.serviceEnded(view.first) : t.serviceNotStarted(view.first)}
        </p>
        {scheduled ? <p className="v2-live-updated">{scheduled}</p> : null}
        {updated(view.updatedAt)}
      </section>
    );
  }

  if (view.kind === "paused") {
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note is-old">{t.timesPaused(clockOf(view.since, lang))}</p>
        {scheduled ? <p className="v2-live-updated">{scheduled}</p> : null}
        {updated(view.updatedAt)}
      </section>
    );
  }

  if (view.kind === "noArrivals") {
    return (
      <section className="v2-live" aria-label={t.liveArrivals}>
        {heading}
        <p className="v2-live-note">{view.live ? t.noArrivals : t.waitingTimes}</p>
        {scheduled ? <p className="v2-live-updated">{scheduled}</p> : null}
        {updated(view.updatedAt)}
      </section>
    );
  }

  return (
    <section className="v2-live" aria-label={t.liveArrivals}>
      {heading}
      {view.carriedFrom ? <p className="v2-live-warn">{t.asOf(updatedAgoLabel(view.carriedFrom, now, t))}</p> : null}
      {view.nearEnd ? <p className="v2-live-warn">{t.lastTrainsSoon(view.nearEnd)}</p> : null}
      <div className="v2-live-grid">
        {view.platforms.map((platform) => (
          <div key={platform.platform} className="v2-live-platform">
            <p className="v2-live-direction">→ {directionLabel(platform.direction, lang)}</p>
            {view.mixedCarriedFrom && platform.carriedFrom ? (
              <p className="v2-live-warn">{t.asOf(updatedAgoLabel(platform.carriedFrom, now, t))}</p>
            ) : null}
            <ul className="v2-live-trains">
              {platform.trains.map((train) => (
                <li key={train.key} className={train.left !== null && train.left <= 1 ? "is-soon" : ""}>
                  <strong>{minutesLabel(train.left, t)}</strong>
                  {train.clock ? <span>{train.clock}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {updated(view.updatedAt)}
    </section>
  );
}
