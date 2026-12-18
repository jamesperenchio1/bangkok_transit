"use client";

import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { ArrowRight, Map as MapIcon, MapPin, Network, Search, Star, X } from "lucide-react";
import { exitItems } from "@/components/StationFacts";
import { shownCode, stationsByCode, type Station } from "@/data/stations";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { stationsByLine } from "@/lib/station-groups";
import { stationName, type Lang, type Strings } from "@/lib/i18n";
import { NetworkSketch } from "./NetworkSketch";
import { StationLive } from "./StationLive";
import { searchStations } from "./search";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName } from "./types";
import type { ExploreMapProps } from "./ExploreMap";

type ExploreMode = "map" | "network";

const COPY: Record<
  Lang,
  {
    viewLabel: string;
    map: string;
    network: string;
    showOnMapLabel: string;
    mapCardLabel: string;
    mapFailedTitle: string;
    mapFailedBody: string;
    mapDegraded: string;
    useNetwork: string;
    retry: string;
    stationCardLabel: string;
  }
> = {
  en: {
    viewLabel: "Explore view",
    map: "Map",
    network: "Network",
    showOnMapLabel: "Show on map",
    mapCardLabel: "Interactive rail map",
    mapFailedTitle: "Map couldn't load",
    mapFailedBody: "The station list and network view still work.",
    mapDegraded: "The map background isn't available — showing the rail network on a plain background.",
    useNetwork: "Use network view",
    retry: "Try again",
    stationCardLabel: "Station details",
  },
  th: {
    viewLabel: "มุมมองสำรวจ",
    map: "แผนที่",
    network: "โครงข่าย",
    showOnMapLabel: "แสดงบนแผนที่",
    mapCardLabel: "แผนที่เส้นทางรถไฟฟ้าแบบโต้ตอบ",
    mapFailedTitle: "โหลดแผนที่ไม่สำเร็จ",
    mapFailedBody: "รายการสถานีและมุมมองโครงข่ายยังใช้งานได้",
    mapDegraded: "พื้นหลังแผนที่ใช้งานไม่ได้ — แสดงโครงข่ายรถไฟฟ้าบนพื้นเรียบ",
    useNetwork: "ใช้มุมมองโครงข่าย",
    retry: "ลองใหม่",
    stationCardLabel: "รายละเอียดสถานี",
  },
};

function stationFromEndpoint(endpoint: Endpoint | null): string | null {
  return endpoint?.kind === "station" ? endpoint.station.code : null;
}

function StationFactsRows({ station, t }: { station: Station; t: Strings }) {
  const exits = exitItems(station.exits ?? []);
  if (!station.landmark && exits.length === 0) return null;
  return (
    <dl className="v2-explore-facts">
      {station.landmark ? (
        <div>
          <dt>{t.landmarkNear}</dt>
          <dd>{station.landmark}</dd>
        </div>
      ) : null}
      {exits.length > 0 ? (
        <div>
          <dt>{t.exits}</dt>
          <dd>
            {exits.map((item) => (
              <span key={item} className="v2-exit-chip">
                {item}
              </span>
            ))}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function StationCard({
  station,
  lang,
  s,
  t,
  isFavorite,
  onToggleFavorite,
  onSetFrom,
  onSetTo,
  onClose,
}: {
  station: Station;
  lang: Lang;
  s: V2Strings;
  t: Strings;
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  onSetFrom: (endpoint: Endpoint) => void;
  onSetTo: (endpoint: Endpoint) => void;
  onClose: () => void;
}) {
  const name = stationName(station, lang);
  const endpoint: Endpoint = { kind: "station", station };
  const active = isFavorite(endpoint);
  return (
    <section className="v2-explore-station-card" aria-label={`${COPY[lang].stationCardLabel}: ${name}`}>
      <div className="v2-explore-station-head">
        <span
          className="v2-line-dot"
          aria-hidden="true"
          style={{ background: LINE_COLORS[station.lines[0]?.line] ?? "var(--v2-muted)" }}
        />
        <span className="v2-code">{shownCode(station)}</span>
        <h2 className="v2-h3">{name}</h2>
        <button
          type="button"
          className="v2-icon-btn v2-icon-btn--sm"
          aria-label={t.close}
          title={t.close}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      {station.lines.length > 0 && (
        <div className="v2-line-row">
          {station.lines.map((line) => (
            <span key={line.line} className="v2-line-chip">
              <span
                className="v2-line-dot"
                aria-hidden="true"
                style={{ background: LINE_COLORS[line.line] ?? line.color }}
              />
              {lineName(line.line, lang)}
            </span>
          ))}
        </div>
      )}
      <StationFactsRows station={station} t={t} />
      <StationLive station={station} />
      <div className="v2-explore-station-actions">
        <button
          type="button"
          className={`v2-icon-btn v2-icon-btn--sm ${active ? "is-active" : ""}`}
          aria-pressed={active}
          aria-label={active ? s.removeFavorite : s.saveFavorite}
          title={active ? s.removeFavorite : s.saveFavorite}
          onClick={() => onToggleFavorite(endpoint)}
        >
          <Star size={15} aria-hidden="true" fill={active ? "currentColor" : "none"} />
        </button>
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
    </section>
  );
}

function StationRow({
  station,
  lang,
  s,
  isFavorite,
  onToggleFavorite,
  onSetFrom,
  onSetTo,
  selected,
  showOnMapLabel,
  onFocus,
}: {
  station: Station;
  lang: Lang;
  s: V2Strings;
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  onSetFrom: (endpoint: Endpoint) => void;
  onSetTo: (endpoint: Endpoint) => void;
  selected: boolean;
  showOnMapLabel: string;
  onFocus: () => void;
}) {
  const name = stationName(station, lang);
  const endpoint: Endpoint = { kind: "station", station };
  const active = isFavorite(endpoint);
  return (
    <li className={`v2-station-row ${selected ? "is-selected" : ""}`.trim()}>
      <button
        type="button"
        className="v2-station-main v2-station-main--button"
        aria-label={`${showOnMapLabel}: ${name}`}
        aria-pressed={selected}
        onClick={onFocus}
      >
        <span
          className="v2-line-dot"
          aria-hidden="true"
          style={{ background: LINE_COLORS[station.lines[0]?.line] ?? "var(--v2-muted)" }}
        />
        <span className="v2-code">{shownCode(station)}</span>
        <span className="v2-station-name">{name}</span>
        <MapPin size={14} aria-hidden="true" className="v2-station-map-icon" />
      </button>
      <div className="v2-station-actions">
        <button
          type="button"
          className={`v2-icon-btn v2-icon-btn--sm ${active ? "is-active" : ""}`}
          aria-pressed={active}
          aria-label={active ? s.removeFavorite : s.saveFavorite}
          title={active ? s.removeFavorite : s.saveFavorite}
          onClick={() => onToggleFavorite(endpoint)}
        >
          <Star size={15} aria-hidden="true" fill={active ? "currentColor" : "none"} />
        </button>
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
}

export function ExploreView({
  from,
  to,
  lang,
  t,
  s,
  isFavorite,
  onToggleFavorite,
  onSetFrom,
  onSetTo,
  onOpenPlanner,
  onPlan,
}: {
  from: Endpoint | null;
  to: Endpoint | null;
  lang: Lang;
  t: Strings;
  s: V2Strings;
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  onSetFrom: (endpoint: Endpoint) => void;
  onSetTo: (endpoint: Endpoint) => void;
  onOpenPlanner: () => void;
  onPlan: () => void;
}) {
  const copy = COPY[lang];
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<ExploreMode>("map");
  const [selectedCode, setSelectedCode] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ code: string; nonce: number } | null>(null);
  const focusNonce = useRef(0);

  // MapLibre lives in its own chunk: importing it here (statically) would
  // pull it into the Home bundle, because V2App imports ExploreView.
  const [MapComponent, setMapComponent] = useState<ComponentType<ExploreMapProps> | null>(null);
  const [mapLoadFailed, setMapLoadFailed] = useState(false);
  const [mapLoadAttempt, setMapLoadAttempt] = useState(0);
  const [mapUnavailable, setMapUnavailable] = useState<string | null>(null);
  const [mapDegraded, setMapDegraded] = useState<"style" | null>(null);
  const [degradedDismissed, setDegradedDismissed] = useState(false);

  useEffect(() => {
    if (mode !== "map" || MapComponent) return;
    let cancelled = false;
    void import("./ExploreMap")
      .then((mod) => {
        if (cancelled) return;
        setMapComponent(() => mod.ExploreMap);
        setMapLoadFailed(false);
      })
      .catch(() => {
        if (!cancelled) setMapLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, MapComponent, mapLoadAttempt]);

  const groups = useMemo(() => stationsByLine(), []);
  const filtered = useMemo(() => (query.trim() ? searchStations(query.trim(), 60) : []), [query]);
  const matchingCodes = useMemo(
    () => (query.trim() ? new Set(filtered.map((station) => station.code)) : null),
    [query, filtered],
  );
  const selectedStation = selectedCode ? (stationsByCode.get(selectedCode) ?? null) : null;
  const mapFailed = mapLoadFailed || mapUnavailable !== null;

  const changeMode = (next: ExploreMode) => {
    setMode(next);
    if (next === "map") {
      setMapDegraded(null);
      setDegradedDismissed(false);
      setMapUnavailable(null);
    }
  };

  const retryMap = () => {
    setMapDegraded(null);
    setDegradedDismissed(false);
    if (mapLoadFailed) {
      setMapLoadFailed(false);
      setMapLoadAttempt((n) => n + 1);
    } else if (mapUnavailable !== null) {
      setMapUnavailable(null);
    }
  };

  const focusStation = (station: Station) => {
    setMode("map");
    setSelectedCode(station.code);
    focusNonce.current += 1;
    setFocusRequest({ code: station.code, nonce: focusNonce.current });
  };

  const handleMapSelect = (station: Station) => {
    setSelectedCode(station.code);
  };

  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.exploreKicker}</p>
        <h1 className="v2-h1">{s.exploreTitle}</h1>
        <p className="v2-small v2-muted">{s.exploreSubtitle}</p>
      </header>

      <div className="v2-explore-toolbar">
        <div className="v2-segmented" role="group" aria-label={copy.viewLabel}>
          <button
            type="button"
            className={`v2-segmented-btn ${mode === "map" ? "is-active" : ""}`.trim()}
            aria-pressed={mode === "map"}
            onClick={() => changeMode("map")}
          >
            <MapIcon size={15} aria-hidden="true" />
            {copy.map}
          </button>
          <button
            type="button"
            className={`v2-segmented-btn ${mode === "network" ? "is-active" : ""}`.trim()}
            aria-pressed={mode === "network"}
            onClick={() => changeMode("network")}
          >
            <Network size={15} aria-hidden="true" />
            {copy.network}
          </button>
        </div>
      </div>

      {(from || to) && (
        <section className="v2-card v2-selection-bar" aria-label={s.exploreSelection}>
          <div className="v2-selection-copy">
            <span className="v2-kicker">{s.exploreSelection}</span>
            <p className="v2-small">
              <span className={from ? "" : "v2-muted"}>{from ? endpointName(from, lang) : s.fromLabel}</span>
              <span aria-hidden="true"> → </span>
              <span className={to ? "" : "v2-muted"}>{to ? endpointName(to, lang) : s.toLabel}</span>
            </p>
          </div>
          <button
            type="button"
            className="v2-btn v2-btn--primary v2-btn--compact"
            onClick={from && to ? onPlan : onOpenPlanner}
          >
            {from && to ? s.planAction : s.openPlanner}
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </section>
      )}

      {mode === "map" ? (
        <section className="v2-card v2-explore-map-card" aria-label={copy.mapCardLabel}>
          {mapFailed ? (
            <div className="v2-explore-map-fallback" role="status">
              <p className="v2-h3">{copy.mapFailedTitle}</p>
              <p className="v2-small v2-muted">{copy.mapFailedBody}</p>
              <div className="v2-actions">
                <button
                  type="button"
                  className="v2-btn v2-btn--primary v2-btn--compact"
                  onClick={() => changeMode("network")}
                >
                  {copy.useNetwork}
                </button>
                <button type="button" className="v2-btn v2-btn--compact" onClick={retryMap}>
                  {copy.retry}
                </button>
              </div>
            </div>
          ) : MapComponent ? (
            <>
              {mapDegraded && !degradedDismissed && (
                <div className="v2-inline-note v2-inline-note--warn v2-explore-map-note" role="status">
                  <span>{copy.mapDegraded}</span>
                  <div className="v2-explore-map-note-actions">
                    <button
                      type="button"
                      className="v2-text-btn"
                      onClick={() => changeMode("network")}
                    >
                      {copy.useNetwork}
                    </button>
                    <button
                      type="button"
                      className="v2-icon-btn v2-icon-btn--sm"
                      aria-label={t.dismiss}
                      title={t.dismiss}
                      onClick={() => setDegradedDismissed(true)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
              <MapComponent
                lang={lang}
                selectedCode={selectedCode}
                focusRequest={focusRequest}
                matchingCodes={matchingCodes}
                startCode={stationFromEndpoint(from)}
                destinationCode={stationFromEndpoint(to)}
                mapLabel={t.mapRegion}
                loadingLabel={t.loadingMap}
                onSelectStation={handleMapSelect}
                onDegraded={() => {
                  setMapDegraded("style");
                  setDegradedDismissed(false);
                }}
                onUnavailable={() => setMapUnavailable("webgl")}
              />
            </>
          ) : (
            <div className="v2-explore-map-placeholder" role="status" aria-live="polite">
              {t.loadingMap}
            </div>
          )}
          {selectedStation && (
            <StationCard
              station={selectedStation}
              lang={lang}
              s={s}
              t={t}
              isFavorite={isFavorite}
              onToggleFavorite={onToggleFavorite}
              onSetFrom={onSetFrom}
              onSetTo={onSetTo}
              onClose={() => setSelectedCode(null)}
            />
          )}
        </section>
      ) : (
        <section className="v2-card v2-network-card" aria-label={s.networkLabel}>
          <NetworkSketch variant="full" label={s.networkLabel} />
        </section>
      )}

      <div className="v2-filter">
        <Search size={16} aria-hidden="true" className="v2-filter-icon" />
        <label htmlFor="v2-explore-filter" className="v2-sr-only">
          {s.filterStations}
        </label>
        <input
          id="v2-explore-filter"
          type="search"
          className="v2-input v2-filter-input"
          placeholder={s.filterStations}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        {query && (
          <button
            type="button"
            className="v2-combobox-clear"
            aria-label={t.clear}
            onClick={() => setQuery("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {query.trim() ? (
        filtered.length > 0 ? (
          <ul className="v2-station-list v2-card v2-station-list--flat">
            {filtered.map((station) => (
              <StationRow
                key={station.code}
                station={station}
                lang={lang}
                s={s}
                isFavorite={isFavorite}
                onToggleFavorite={onToggleFavorite}
                onSetFrom={onSetFrom}
                onSetTo={onSetTo}
                selected={selectedCode === station.code}
                showOnMapLabel={copy.showOnMapLabel}
                onFocus={() => focusStation(station)}
              />
            ))}
          </ul>
        ) : (
          <p className="v2-empty-note">{s.noStationMatches}</p>
        )
      ) : (
        <div className="v2-line-groups">
          {groups.map(({ line, stations: list }) => (
            <details key={line} className="v2-line-group">
              <summary className="v2-line-summary">
                <span className="v2-line-bar" aria-hidden="true" style={{ background: LINE_COLORS[line] }} />
                <span className="v2-line-summary-name">{lineName(line, lang)}</span>
                <span className="v2-caption">{list.length}</span>
              </summary>
              <ul className="v2-station-list">
                {list.map((station) => (
                  <StationRow
                    key={station.code}
                    station={station}
                    lang={lang}
                    s={s}
                    isFavorite={isFavorite}
                    onToggleFavorite={onToggleFavorite}
                    onSetFrom={onSetFrom}
                    onSetTo={onSetTo}
                    selected={selectedCode === station.code}
                    showOnMapLabel={copy.showOnMapLabel}
                    onFocus={() => focusStation(station)}
                  />
                ))}
              </ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
