"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpDown,
  Clock,
  LocateFixed,
  MapPin,
  Route,
} from "lucide-react";
import { shownCode, stations, stationsByCode } from "@/data/stations";
import { LINE_COLORS } from "@/lib/line-colors";
import { distanceLabel, nearestStations } from "@/lib/nearest-station";
import { useGeolocation } from "@/lib/use-geolocation";
import { stationName, type Lang, type Strings } from "@/lib/i18n";
import { EndpointCombobox } from "./EndpointCombobox";
import { NetworkSketch } from "./NetworkSketch";
import type { V2Strings } from "./strings";
import type { Endpoint, ResolvedFavorite, ResolvedRecent } from "./types";
import { endpointName, endpointSecondary, sameEndpoint } from "./types";

const STATIONS_BY_NAME = [...stations].sort((a, b) => a.nameEn.localeCompare(b.nameEn));

export interface HomeActiveSummary {
  stepIndex: number;
  totalSteps: number;
  fromName: string;
  toName: string;
}

export interface HomeViewProps {
  lang: Lang;
  t: Strings;
  s: V2Strings;
  from: Endpoint | null;
  to: Endpoint | null;
  onFromChange: (endpoint: Endpoint | null) => void;
  onToChange: (endpoint: Endpoint | null) => void;
  onSwap: () => void;
  onPlan: () => void;
  active: HomeActiveSummary | null;
  onResumeActive: () => void;
  onCancelActive: () => void;
  favorites: ResolvedFavorite[];
  recents: ResolvedRecent[];
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  onSetFrom: (endpoint: Endpoint) => void;
  onSetTo: (endpoint: Endpoint) => void;
  onOpenRecent: (from: Endpoint, to: Endpoint) => void;
  onOpenSaved: () => void;
  onOpenExplore: () => void;
}

export function HomeView({
  lang,
  t,
  s,
  from,
  to,
  onFromChange,
  onToChange,
  onSwap,
  onPlan,
  active,
  onResumeActive,
  onCancelActive,
  favorites,
  recents,
  isFavorite,
  onToggleFavorite,
  onSetFrom,
  onSetTo,
  onOpenRecent,
  onOpenSaved,
  onOpenExplore,
}: HomeViewProps) {
  const [anchorCode, setAnchorCode] = useState("");
  const [geoEnabled, setGeoEnabled] = useState(false);
  const geo = useGeolocation(geoEnabled);
  const geoPos = geo.position ?? geo.settled;

  const requestLocation = () => {
    setAnchorCode("");
    if (geoEnabled) {
      setGeoEnabled(false);
      window.setTimeout(() => setGeoEnabled(true), 60);
    } else {
      setGeoEnabled(true);
    }
  };

  const anchorStation = anchorCode ? stationsByCode.get(anchorCode) : undefined;
  const nearby = useMemo(() => {
    const point = geoPos
      ? { lat: geoPos.lat, lon: geoPos.lon }
      : anchorStation
        ? { lat: anchorStation.lat, lon: anchorStation.lon }
        : null;
    if (!point) return [];
    return nearestStations(point.lat, point.lon, { limit: 6 })
      .filter((entry) => !(anchorStation && !geoPos && entry.station.code === anchorStation.code))
      .slice(0, 4);
  }, [geoPos, anchorStation]);

  const nearbyHeading = geoPos
    ? s.nearYou
    : anchorStation
      ? s.nearStation(stationName(anchorStation, lang))
      : null;

  const geoError =
    geoEnabled && geo.error
      ? geo.error === "denied"
        ? s.locationDenied
        : geo.error === "unsupported"
          ? s.locationUnsupported
          : s.locationTimeout
      : null;
  const waitingForLocation = geoEnabled && !geoPos && !geoError;

  return (
    <div className="v2-view v2-home">
      <section className="v2-hero" aria-labelledby="v2-home-title">
        <div className="v2-hero-art" aria-hidden="true">
          <NetworkSketch variant="backdrop" />
        </div>
        <div className="v2-hero-head">
          <p className="v2-kicker">{s.homeKicker}</p>
          <h1 id="v2-home-title" className="v2-title">
            {s.homeTitle}
          </h1>
          <p className="v2-body v2-hero-sub">{s.homeSubtitle}</p>
        </div>

        <form
          className="v2-search-card"
          onSubmit={(event) => {
            event.preventDefault();
            if (from && to) onPlan();
          }}
        >
          <div className="v2-endpoint-fields">
            <div className="v2-endpoint-field-row">
              <span className="v2-rail-marker v2-rail-marker--from" aria-hidden="true" />
              <EndpointCombobox
                id="v2-from"
                label={s.fromLabel}
                placeholder={s.searchPlaceholder}
                lang={lang}
                s={s}
                clearLabel={t.clearStart}
                value={from}
                onChange={onFromChange}
                favorite={{
                  active: from ? isFavorite(from) : false,
                  onToggle: () => from && onToggleFavorite(from),
                }}
              />
            </div>
            <div className="v2-endpoint-field-row">
              <span className="v2-rail-marker v2-rail-marker--to" aria-hidden="true" />
              <EndpointCombobox
                id="v2-to"
                label={s.toLabel}
                placeholder={s.searchPlaceholder}
                lang={lang}
                s={s}
                clearLabel={t.clearDestination}
                value={to}
                onChange={onToChange}
                favorite={{
                  active: to ? isFavorite(to) : false,
                  onToggle: () => to && onToggleFavorite(to),
                }}
              />
            </div>
            <button
              type="button"
              className="v2-swap-btn"
              onClick={onSwap}
              aria-label={t.swap}
              title={t.swap}
              disabled={!from && !to}
            >
              <ArrowUpDown size={18} aria-hidden="true" />
            </button>
          </div>

          {from && to && sameEndpoint(from, to) && (
            <p className="v2-inline-note" role="status">
              {s.samePlaceBody}
            </p>
          )}

          <div className="v2-search-submit">
            <button type="submit" className="v2-btn v2-btn--primary v2-btn--block" disabled={!from || !to}>
              <Route size={18} aria-hidden="true" />
              {s.planAction}
            </button>
            <p className="v2-caption v2-search-hint">{s.searchHint}</p>
          </div>
        </form>

        {active && (
          <section className="v2-card v2-resume-card" aria-label={s.resumeKicker}>
            <div className="v2-resume-top">
              <span className="v2-pill v2-pill--signal">{s.resumeKicker}</span>
              <span className="v2-confidence">
                <Clock size={12} aria-hidden="true" />
                {s.scheduledLong}
              </span>
            </div>
            <p className="v2-h3 v2-resume-route">
              {active.fromName} <span aria-hidden="true">→</span> {active.toName}
            </p>
            <p className="v2-small">{s.resumeStep(active.stepIndex + 1, active.totalSteps)}</p>
            <div
              className="v2-progress"
              role="progressbar"
              aria-label={s.progressLabel}
              aria-valuemin={1}
              aria-valuemax={active.totalSteps}
              aria-valuenow={active.stepIndex + 1}
            >
              <span style={{ width: `${Math.round(((active.stepIndex + 1) / active.totalSteps) * 100)}%` }} />
            </div>
            <div className="v2-actions">
              <button type="button" className="v2-btn v2-btn--primary" onClick={onResumeActive}>
                {s.resumeAction}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="v2-btn v2-btn--ghost" onClick={onCancelActive}>
                {s.cancelAction}
              </button>
            </div>
          </section>
        )}
      </section>

      <section className="v2-section" aria-labelledby="v2-quick-routes">
        <div className="v2-section-head">
          <h2 id="v2-quick-routes" className="v2-h2">
            {s.quickRoutes}
          </h2>
          {recents.length > 0 && (
            <button type="button" className="v2-text-btn" onClick={onOpenSaved}>
              {s.seeAll}
            </button>
          )}
        </div>
        {recents.length > 0 ? (
          <div className="v2-quick-row">
            {recents.slice(0, 4).map((recent) => (
              <button
                key={recent.id}
                type="button"
                className="v2-quick-card"
                onClick={() => onOpenRecent(recent.from, recent.to)}
              >
                <span className="v2-quick-route">
                  <span className="v2-quick-endpoint">{endpointName(recent.from, lang)}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                  <span className="v2-quick-endpoint">{endpointName(recent.to, lang)}</span>
                </span>
                <span className="v2-caption v2-inline">
                  <Clock size={12} aria-hidden="true" /> {s.scheduledLong}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="v2-empty-note">{s.quickRoutesEmpty}</p>
        )}
      </section>

      <section className="v2-section" aria-labelledby="v2-quick-places">
        <div className="v2-section-head">
          <h2 id="v2-quick-places" className="v2-h2">
            {s.quickPlaces}
          </h2>
          {favorites.length > 0 && (
            <button type="button" className="v2-text-btn" onClick={onOpenSaved}>
              {s.seeAll}
            </button>
          )}
        </div>
        {favorites.length > 0 ? (
          <ul className="v2-fav-quick-list">
            {favorites.slice(0, 4).map((favorite) => {
              const name = endpointName(favorite.endpoint, lang);
              const endpoint = favorite.endpoint;
              return (
                <li key={favorite.id} className="v2-fav-quick">
                  <div className="v2-fav-quick-info">
                    {endpoint.kind === "place" ? (
                      <MapPin size={15} aria-hidden="true" className="v2-place-icon" />
                    ) : (
                      <span
                        className="v2-line-dot"
                        aria-hidden="true"
                        style={{ background: LINE_COLORS[endpoint.station.lines[0]?.line] ?? "var(--v2-muted)" }}
                      />
                    )}
                    <span className="v2-fav-quick-name">
                      <span className="v2-fav-quick-title">{name}</span>
                      <span className="v2-caption">
                        {endpoint.kind === "station"
                          ? `${shownCode(endpoint.station)} · ${s.stationType}`
                          : `${s.placeType}${endpoint.place.detail ? ` · ${endpoint.place.detail}` : ""}`}
                      </span>
                    </span>
                  </div>
                  <div className="v2-fav-quick-actions">
                    <button
                      type="button"
                      className="v2-mini-btn"
                      aria-label={`${s.fromShort}: ${name}`}
                      onClick={() => onSetFrom(endpoint)}
                    >
                      {s.fromShort}
                    </button>
                    <button
                      type="button"
                      className="v2-mini-btn"
                      aria-label={`${s.toShort}: ${name}`}
                      onClick={() => onSetTo(endpoint)}
                    >
                      {s.toShort}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="v2-empty-note">{s.quickPlacesEmpty}</p>
        )}
      </section>

      <section className="v2-section" aria-labelledby="v2-nearby-title">
        <div className="v2-card v2-nearby-card">
          <div className="v2-section-head v2-section-head--tight">
            <h2 id="v2-nearby-title" className="v2-h2">
              {s.nearbyTitle}
            </h2>
            <button
              type="button"
              className="v2-btn v2-btn--compact"
              onClick={requestLocation}
              disabled={waitingForLocation}
              aria-busy={waitingForLocation}
            >
              <LocateFixed size={16} aria-hidden="true" />
              {waitingForLocation ? s.waitingLocation : s.useLocation}
            </button>
          </div>
          <p className="v2-small v2-nearby-help">{s.nearbyHelp}</p>

          <div className="v2-select-field">
            <label htmlFor="v2-nearby-select" className="v2-field-label">
              {s.nearbyPick}
            </label>
            <select
              id="v2-nearby-select"
              className="v2-select"
              aria-label={s.nearbySelectLabel}
              value={anchorCode}
              onChange={(event) => {
                const code = event.target.value;
                setAnchorCode(code);
                if (code) setGeoEnabled(false);
              }}
            >
              <option value="">{s.nearbyPick}</option>
              {STATIONS_BY_NAME.map((station) => (
                <option key={station.code} value={station.code}>
                  {stationName(station, lang)} ({shownCode(station)})
                </option>
              ))}
            </select>
          </div>

          {geoError && (
            <p className="v2-inline-note v2-inline-note--warn" role="status">
              {geoError}
            </p>
          )}
          {waitingForLocation && (
            <p className="v2-inline-note" role="status">
              {s.waitingLocation}
            </p>
          )}

          {nearbyHeading && nearby.length > 0 && (
            <div className="v2-nearby-results">
              <p className="v2-kicker v2-nearby-heading">{nearbyHeading}</p>
              <ul className="v2-nearby-list">
                {nearby.map(({ station, meters }) => {
                  const name = stationName(station, lang);
                  const endpoint: Endpoint = { kind: "station", station };
                  return (
                    <li key={station.code} className="v2-nearby-row">
                      <div className="v2-nearby-main">
                        <span
                          className="v2-line-dot"
                          aria-hidden="true"
                          style={{ background: LINE_COLORS[station.lines[0]?.line] ?? "var(--v2-muted)" }}
                        />
                        <span className="v2-nearby-name">
                          <span className="v2-nearby-title">{name}</span>
                          <span className="v2-caption">
                            {shownCode(station)} · {distanceLabel(meters, lang)}
                          </span>
                        </span>
                      </div>
                      <div className="v2-fav-quick-actions">
                        <button
                          type="button"
                          className="v2-mini-btn"
                          aria-label={`${s.fromShort}: ${name}`}
                          onClick={() => onSetFrom(endpoint)}
                        >
                          {s.fromShort}
                        </button>
                        <button
                          type="button"
                          className="v2-mini-btn"
                          aria-label={`${s.toShort}: ${name}`}
                          onClick={() => onSetTo(endpoint)}
                        >
                          {s.toShort}
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </section>

      <section className="v2-section">
        <button type="button" className="v2-explore-link" onClick={onOpenExplore}>
          <div className="v2-explore-link-art" aria-hidden="true">
            <NetworkSketch variant="backdrop" />
          </div>
          <span className="v2-explore-link-copy">
            <span className="v2-kicker">{s.exploreKicker}</span>
            <span className="v2-h3">{s.exploreLink}</span>
            <span className="v2-small">{s.exploreMeta}</span>
          </span>
          <ArrowRight size={20} aria-hidden="true" className="v2-explore-link-arrow" />
        </button>
      </section>

      {from && to && (
        <p className="v2-sr-only" aria-live="polite">
          {endpointName(from, lang)} → {endpointName(to, lang)}
          {from.kind === "station" ? ` ${endpointSecondary(from, lang)}` : ""}
        </p>
      )}
    </div>
  );
}
