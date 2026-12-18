"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { shownCode, stations, stationsByCode, type Station } from "@/data/stations";
import {
  loadLineGeometryInBackground,
  loadedLineGeometry,
  stationLineSegments,
  type LineSegments,
} from "@/lib/line-geometry";
import { FOCUS_ZOOM_FLOOR, lineKeys, lineTracks, stationLineColor } from "@/lib/map-data";
import { LINE_COLORS } from "@/lib/line-colors";
import type { Lang } from "@/lib/i18n";
import { motionDuration, useSettingsStore } from "@/lib/settings-store";
import {
  isDarkTheme,
  mapPalette,
  mapStyleUrl,
  resolveDarkTheme,
  systemPrefersDark,
} from "@/lib/map-style";

// MapLibre uses [lon, lat] everywhere, the opposite of the app's [lat, lon].
const STATION_BOUNDS: [[number, number], [number, number]] = [
  [Math.min(...stations.map((s) => s.lon)), Math.min(...stations.map((s) => s.lat))],
  [Math.max(...stations.map((s) => s.lon)), Math.max(...stations.map((s) => s.lat))],
];

// See components/TransitMap.tsx: Next's bundler can't resolve the worker via
// new URL(...) inside node_modules, so point at the static copy in public/.
maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const LINES_SOURCE = "explore-lines";
const LINES_LAYER = "explore-lines-layer";
const STATIONS_SOURCE = "explore-stations";
const STATIONS_HIT_LAYER = "explore-stations-hit-layer";
const STATIONS_LAYER = "explore-stations-layer";
const STATIONS_LABEL_LAYER = "explore-stations-label-layer";

// Same basemap trimming as the classic map: the basemap's own station icons
// would fight our labelled stations, and dense POI/3D layers only cost GPU.
const DROPPED_STYLE_LAYERS = new Set(["poi_transit", "building-3d", "poi_r20", "poi_r7"]);

const LINE_COLOR_MATCH = [
  "match",
  ["get", "line"],
  ...lineKeys.flatMap((line) => [line, LINE_COLORS[line]]),
  "#666",
] as unknown as maplibregl.ExpressionSpecification;

function isBilingualLabel(layer: maplibregl.LayerSpecification): boolean {
  return layer.type === "symbol" && JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name:latin");
}

function basemapLabelField(lang: Lang): maplibregl.ExpressionSpecification {
  return lang === "th"
    ? ["coalesce", ["get", "name:th"], ["get", "name:nonlatin"], ["get", "name"]]
    : ["coalesce", ["get", "name:latin"], ["get", "name_en"], ["get", "name"]];
}

function stationLabelField(lang: Lang): maplibregl.ExpressionSpecification {
  const nameKey = lang === "th" ? "nameTh" : "nameEn";
  const withCode = [
    "format",
    ["get", nameKey],
    {},
    "\n",
    {},
    ["get", "shownCode"],
    { "font-scale": 0.8 },
  ];
  return [
    "step",
    ["zoom"],
    ["get", nameKey],
    14,
    withCode,
  ] as unknown as maplibregl.ExpressionSpecification;
}

function fallbackStyle(dark: boolean): maplibregl.StyleSpecification {
  return {
    version: 8,
    glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
    sources: {},
    layers: [
      {
        id: "fallback-background",
        type: "background",
        paint: { "background-color": mapPalette(dark).background },
      },
    ],
  };
}

function baseLinesGeoJSON(segmentsByLine: LineSegments): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  return {
    type: "FeatureCollection",
    features: lineTracks(segmentsByLine).map(({ line, points }) => ({
      type: "Feature",
      properties: { line },
      geometry: { type: "LineString", coordinates: points.map(([lat, lon]) => [lon, lat]) },
    })),
  };
}

interface StationViewState {
  selectedCode: string | null;
  matchingCodes: ReadonlySet<string> | null;
  startCode: string | null;
  destinationCode: string | null;
}

function stationsGeoJSON({
  selectedCode,
  matchingCodes,
  startCode,
  destinationCode,
}: StationViewState): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: stations.map((station) => {
      const selected = station.code === selectedCode;
      const isStart = station.code === startCode;
      const isDestination = station.code === destinationCode;
      const pinned = selected || isStart || isDestination;
      const dimmed = !pinned && matchingCodes !== null && !matchingCodes.has(station.code);
      const interchange = station.lines.length > 1;
      return {
        type: "Feature",
        properties: {
          code: station.code,
          shownCode: shownCode(station),
          nameEn: station.nameEn,
          nameTh: station.nameTh || station.nameEn,
          fillColor: stationLineColor(station),
          radius: selected ? 8 : interchange ? 6.5 : 4.5,
          strokeColor: selected ? "#e8a317" : isStart || isDestination ? "#16a34a" : "#ffffff",
          strokeWidth: selected ? 4 : isStart || isDestination ? 3 : 1.5,
          dimmed,
          sortKey: pinned ? 0 : interchange ? 2 : 3,
        },
        geometry: { type: "Point", coordinates: [station.lon, station.lat] },
      };
    }),
  };
}

export interface ExploreMapFocus {
  code: string;
  nonce: number;
}

export interface ExploreMapProps {
  lang: Lang;
  selectedCode: string | null;
  focusRequest: ExploreMapFocus | null;
  matchingCodes: ReadonlySet<string> | null;
  startCode: string | null;
  destinationCode: string | null;
  mapLabel: string;
  loadingLabel: string;
  onSelectStation: (station: Station) => void;
  onDegraded: (reason: "style") => void;
  onUnavailable: (reason: "webgl") => void;
}

/**
 * The V2 Explore map: one MapLibre instance, loaded only when the Explore map
 * view mounts. The app's station list and schematic network stay the
 * accessible, offline-safe path; this is the spatial view beside them.
 */
export function ExploreMap({
  lang,
  selectedCode,
  focusRequest,
  matchingCodes,
  startCode,
  destinationCode,
  mapLabel,
  loadingLabel,
  onSelectStation,
  onDegraded,
  onUnavailable,
}: ExploreMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const loadedRef = useRef(false);
  const geometryRef = useRef<LineSegments | null>(null);
  const stopGeometryRef = useRef<(() => void) | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const darkRef = useRef(false);
  const appliedDarkRef = useRef<boolean | null>(null);
  const switchStyleRef = useRef<((nextDark: boolean) => void) | null>(null);
  const langRef = useRef(lang);
  const basemapLabelLayersRef = useRef<Set<string>>(new Set());
  const [styleEpoch, setStyleEpoch] = useState(0);
  const [ready, setReady] = useState(false);

  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  const theme = useSettingsStore((state) => state.settings.theme);
  const dark = resolveDarkTheme(theme, systemDark);

  const viewRef = useRef<StationViewState>({
    selectedCode,
    matchingCodes,
    startCode,
    destinationCode,
  });
  useEffect(() => {
    viewRef.current = { selectedCode, matchingCodes, startCode, destinationCode };
  });

  const callbacksRef = useRef({ onSelectStation, onDegraded, onUnavailable });
  useEffect(() => {
    callbacksRef.current = { onSelectStation, onDegraded, onUnavailable };
  });

  // Create the map once per mount. React Strict Mode's dev double-mount tears
  // this instance down and creates a fresh one; ordinary re-renders never do.
  useEffect(() => {
    if (!containerRef.current) return;
    const styleState = {
      basemapLabelLayers: new Set<string>(),
    };
    basemapLabelLayersRef.current = styleState.basemapLabelLayers;
    const transformStyle = (
      _previous: maplibregl.StyleSpecification | undefined,
      next: maplibregl.StyleSpecification,
    ): maplibregl.StyleSpecification => {
      const currentLang = langRef.current;
      return {
        ...next,
        layers: next.layers
          .filter((layer) => !DROPPED_STYLE_LAYERS.has(layer.id))
          .map((layer) => {
            if (!isBilingualLabel(layer) || layer.type !== "symbol") return layer;
            styleState.basemapLabelLayers.add(layer.id);
            return { ...layer, layout: { ...layer.layout, "text-field": basemapLabelField(currentLang) } };
          }),
      };
    };

    const startDark = isDarkTheme();
    darkRef.current = startDark;
    appliedDarkRef.current = startDark;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        bounds: STATION_BOUNDS,
        fitBoundsOptions: { padding: 24 },
        clickTolerance: 12,
        attributionControl: { compact: true },
      });
    } catch {
      callbacksRef.current.onUnavailable("webgl");
      return;
    }
    mapRef.current = map;
    const canvas = map.getCanvas();
    canvas.setAttribute("aria-hidden", "true");
    canvas.setAttribute("tabindex", "-1");

    let requestedStyle: string | null = null;
    const applyStyle = (url: string) => {
      requestedStyle = url;
      map.setStyle(url, { diff: false, transformStyle });
    };
    switchStyleRef.current = (nextDark: boolean) => {
      applyStyle(mapStyleUrl(nextDark));
    };
    applyStyle(mapStyleUrl(startDark));

    // A failed basemap style falls back to the app's plain ground so the rail
    // lines and stations are still drawn; the page shows a note and offers
    // Network view. Tile/font errors are ignored so they can never escape as
    // unhandled errors.
    map.on("error", (event) => {
      if (mapRef.current !== map) return;
      const failed = (event.error as { url?: string } | undefined)?.url;
      if (!requestedStyle || !failed?.startsWith(requestedStyle)) return;
      requestedStyle = null;
      map.setStyle(fallbackStyle(darkRef.current));
      callbacksRef.current.onDegraded("style");
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-left");

    map.on("click", (event) => {
      if (mapRef.current !== map) return;
      if (!map.getLayer(STATIONS_HIT_LAYER)) return;
      const features = map.queryRenderedFeatures(event.point, { layers: [STATIONS_HIT_LAYER] });
      const code = features[0]?.properties?.code as string | undefined;
      const station = code ? stationsByCode.get(code) : undefined;
      if (station) callbacksRef.current.onSelectStation(station);
    });

    let initialFitDone = false;
    const tryFit = () => {
      map.resize();
      const container = map.getContainer();
      if (container.clientWidth === 0 || container.clientHeight === 0) return false;
      map.fitBounds(STATION_BOUNDS, { padding: 24, duration: 0 });
      return true;
    };

    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current !== map) return;
      map.resize();
      if (!initialFitDone && loadedRef.current && tryFit()) initialFitDone = true;
    });
    resizeObserver.observe(containerRef.current);
    resizeObserverRef.current = resizeObserver;

    const addExploreLayers = () => {
      if (map.getSource(LINES_SOURCE)) return;
      const palette = mapPalette(darkRef.current);
      const view = viewRef.current;

      const known = geometryRef.current ?? loadedLineGeometry();
      if (known) geometryRef.current = known;
      map.addSource(LINES_SOURCE, {
        type: "geojson",
        data: baseLinesGeoJSON(known ?? stationLineSegments()),
      });
      map.addLayer({
        id: LINES_LAYER,
        type: "line",
        source: LINES_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": LINE_COLOR_MATCH,
          "line-width": 4,
          "line-opacity": 0.9,
        },
      });

      if (!known && !stopGeometryRef.current) {
        stopGeometryRef.current = loadLineGeometryInBackground((segmentsByLine) => {
          if (mapRef.current !== map) return;
          geometryRef.current = segmentsByLine;
          map.getSource<maplibregl.GeoJSONSource>(LINES_SOURCE)?.setData(baseLinesGeoJSON(segmentsByLine));
        });
      }

      map.addSource(STATIONS_SOURCE, {
        type: "geojson",
        data: stationsGeoJSON(view),
      });
      // 22 px radius = a 44 px diameter hit target, independent of the drawn
      // dot size, so fingertips can pick a station without zooming in.
      map.addLayer({
        id: STATIONS_HIT_LAYER,
        type: "circle",
        source: STATIONS_SOURCE,
        paint: {
          "circle-radius": 22,
          "circle-color": "#000000",
          "circle-opacity": 0,
        },
      });
      map.addLayer({
        id: STATIONS_LAYER,
        type: "circle",
        source: STATIONS_SOURCE,
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": ["case", ["get", "dimmed"], palette.dimmedStationFill, ["get", "fillColor"]],
          "circle-opacity": ["case", ["get", "dimmed"], 0.55, 1],
          "circle-stroke-color": [
            "case",
            ["get", "dimmed"],
            palette.dimmedStationStroke,
            ["get", "strokeColor"],
          ],
          "circle-stroke-width": ["get", "strokeWidth"],
        },
      });
      map.addLayer({
        id: STATIONS_LABEL_LAYER,
        type: "symbol",
        source: STATIONS_SOURCE,
        minzoom: 11,
        layout: {
          "text-field": stationLabelField(langRef.current),
          "text-font": ["Noto Sans Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 11, 10, 14, 12, 16, 14],
          "text-variable-anchor": ["left", "right", "top", "bottom"],
          "text-radial-offset": 0.8,
          "text-justify": "auto",
          "text-max-width": 8,
          "text-padding": 2,
          "symbol-sort-key": ["get", "sortKey"],
        },
        paint: {
          "text-color": palette.labelText,
          "text-halo-color": palette.labelHalo,
          "text-halo-width": 1.6,
          "text-opacity": ["case", ["get", "dimmed"], 0.3, 1],
        },
      });
    };

    map.on("style.load", () => {
      if (mapRef.current !== map) return;
      requestedStyle = null;
      addExploreLayers();
      if (loadedRef.current) {
        // Theme switch: layers were rebuilt with the new palette; let the
        // data/label effects re-apply against them.
        setStyleEpoch((n) => n + 1);
        return;
      }
      loadedRef.current = true;
      map.on("mouseenter", STATIONS_HIT_LAYER, () => {
        if (mapRef.current === map) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", STATIONS_HIT_LAYER, () => {
        if (mapRef.current === map) map.getCanvas().style.cursor = "";
      });
      if (tryFit()) initialFitDone = true;
      setReady(true);
    });

    return () => {
      switchStyleRef.current = null;
      resizeObserver.disconnect();
      resizeObserverRef.current = null;
      stopGeometryRef.current?.();
      stopGeometryRef.current = null;
      mapRef.current = null;
      loadedRef.current = false;
      styleState.basemapLabelLayers.clear();
      try {
        map.remove();
      } catch {
        // MapLibre can throw if the WebGL context was already lost; the
        // instance is being discarded either way.
      }
    };
  }, []);

  // Theme: swap the basemap without recreating the map. A theme switch
  // replaces all sources/layers; `style.load` rebuilds them and styleEpoch
  // re-runs the data and label effects.
  useEffect(() => {
    darkRef.current = dark;
    const map = mapRef.current;
    if (!map || appliedDarkRef.current === dark) return;
    appliedDarkRef.current = dark;
    switchStyleRef.current?.(dark);
  }, [dark]);

  // Station labels follow the app language immediately, without waiting for
  // a style reload; basemap labels swap too where the style marks them as
  // bilingual.
  useEffect(() => {
    langRef.current = lang;
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      if (mapRef.current !== map) return;
      if (!map.getLayer(STATIONS_LABEL_LAYER)) return;
      map.setLayoutProperty(STATIONS_LABEL_LAYER, "text-field", stationLabelField(lang));
      for (const id of basemapLabelLayersRef.current) {
        if (map.getLayer(id)) map.setLayoutProperty(id, "text-field", basemapLabelField(lang));
      }
    };
    apply();
    if (!loadedRef.current) map.once("style.load", apply);
  }, [lang, styleEpoch]);

  // Selection + filter changes update the existing station source. Never
  // re-add layers here: setData keeps the map state and is cheaper.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      if (mapRef.current !== map) return;
      map
        .getSource<maplibregl.GeoJSONSource>(STATIONS_SOURCE)
        ?.setData(stationsGeoJSON({ selectedCode, matchingCodes, startCode, destinationCode }));
    };
    apply();
    if (!loadedRef.current) map.once("style.load", apply);
  }, [selectedCode, matchingCodes, startCode, destinationCode, styleEpoch]);

  // A station picked from the list is brought into view on the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusRequest) return;
    const station = stationsByCode.get(focusRequest.code);
    if (!station) return;
    const apply = () => {
      if (mapRef.current !== map) return;
      map.stop();
      map.easeTo({
        center: [station.lon, station.lat],
        zoom: Math.max(map.getZoom(), FOCUS_ZOOM_FLOOR),
        duration: motionDuration(500),
      });
    };
    // Wait for the first style load: its initial fitBounds would otherwise
    // run after this and pull the camera back to the whole network.
    if (loadedRef.current) apply();
    else map.once("style.load", apply);
  }, [focusRequest]);

  return (
    <div className="v2-explore-map-shell">
      <div
        ref={containerRef}
        className="v2-explore-map-canvas"
        role="group"
        aria-label={mapLabel}
      />
      {!ready && (
        <div className="v2-explore-map-overlay" role="status" aria-live="polite">
          {loadingLabel}
        </div>
      )}
    </div>
  );
}
