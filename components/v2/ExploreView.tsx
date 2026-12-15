"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Search, Star, X } from "lucide-react";
import { shownCode, type Station } from "@/data/stations";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { stationsByLine } from "@/lib/station-groups";
import { stationName, type Lang, type Strings } from "@/lib/i18n";
import { NetworkSketch } from "./NetworkSketch";
import { searchStations } from "./search";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName } from "./types";

function StationRow({
  station,
  lang,
  s,
  isFavorite,
  onToggleFavorite,
  onSetFrom,
  onSetTo,
}: {
  station: Station;
  lang: Lang;
  s: V2Strings;
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  onSetFrom: (endpoint: Endpoint) => void;
  onSetTo: (endpoint: Endpoint) => void;
}) {
  const name = stationName(station, lang);
  const endpoint: Endpoint = { kind: "station", station };
  const active = isFavorite(endpoint);
  return (
    <li className="v2-station-row">
      <div className="v2-station-main">
        <span
          className="v2-line-dot"
          aria-hidden="true"
          style={{ background: LINE_COLORS[station.lines[0]?.line] ?? "var(--v2-muted)" }}
        />
        <span className="v2-code">{shownCode(station)}</span>
        <span className="v2-station-name">{name}</span>
      </div>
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
  const [query, setQuery] = useState("");
  const groups = useMemo(() => stationsByLine(), []);
  const filtered = useMemo(() => (query.trim() ? searchStations(query.trim(), 60) : []), [query]);

  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.exploreKicker}</p>
        <h1 className="v2-h1">{s.exploreTitle}</h1>
        <p className="v2-small v2-muted">{s.exploreSubtitle}</p>
      </header>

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

      <section className="v2-card v2-network-card" aria-label={s.networkLabel}>
        <NetworkSketch variant="full" label={s.networkLabel} />
      </section>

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
