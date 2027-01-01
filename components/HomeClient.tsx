"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import "./planner/mobile.css";
import { MAX_RAIL_WALK, withinRailWalk } from "@/lib/rail-access";
import { AlertTriangle, ArrowRight, Search, WifiOff, Navigation, ChevronRight, MapPin } from "lucide-react";
import { stationsByCode, shownCode, type Station } from "@/data/stations";
import { MobileNav } from "@/components/planner/MobileNav";
import { previousTrip, endTrip } from "@/lib/journey-memory";
import { useBackLayer } from "@/lib/use-back-layer";
import { fareText } from "@/lib/fare-text";
import type { RoutePanelState } from "@/components/RoutePanel";
import { StationSearch, type SearchField } from "@/components/StationSearch";
import { TripBar } from "@/components/planner/TripBar";
import { lineName } from "@/lib/line-colors";
import { routeOptions as findRouteOptions } from "@/lib/itinerary";
import { chooseStationForPlace } from "@/lib/place-station";
import { SettingsMenu } from "@/components/SettingsMenu";
import { InstallHint } from "@/components/InstallHint";
import { MapLegend } from "@/components/MapLegend";
import { StopAlertBanner } from "@/components/StopAlertControl";
import { useStopAlert } from "@/lib/use-stop-alert";
import { findPath, linesInTheWay, walkEstimate } from "@/lib/transit-graph";
import { useGeolocation } from "@/lib/use-geolocation";
import { startArrivalsPolling, useArrivalsStore } from "@/lib/arrivals-store";
import { scheduleOfflineWarm } from "@/lib/offline-warm";
import { fetchLineGeometry, haversineMeters } from "@/lib/line-geometry";
import { whenMapPainted } from "@/lib/map-ready";
import { distanceLabel, nearestStation } from "@/lib/nearest-station";
import type { FinalWalk } from "@/lib/place-station";
import { useWalkingRoute } from "@/lib/use-walking-route";
import type { Place } from "@/lib/google-places";
import { computeFare } from "@/lib/fares";
import { useFares } from "@/lib/use-fares";
import { restoreLang, stationName, useLangStore, useT } from "@/lib/i18n";
import { restoreSettings, useSettingsStore } from "@/lib/settings-store";
import { googleMapsKey } from "@/lib/google-maps";
import { chooseMap } from "@/lib/map-provider";
import { firstRideLeg, tripTiming } from "@/lib/trip-time";
import { useArrivals } from "@/lib/use-arrivals";
import { tapFeedback } from "@/lib/haptics";

// Line geometry starts downloading with hydration. The map chunk itself is
// requested when its component first renders: MapLibre by default, Google
// only when the rider has chosen it, so a default visit never loads Google.
if (typeof window !== "undefined") void fetchLineGeometry();

const RoutePanel = dynamic(() => import("./RoutePanel").then(m => m.RoutePanel), { ssr: false });
const TransitMap = dynamic(() => import("@/components/TransitMap").then((m) => m.TransitMap), {
  ssr: false,
});

const GoogleTransitMap = dynamic(
  () => import("@/components/GoogleTransitMap").then((m) => m.GoogleTransitMap),
  { ssr: false },
);

// Station details load on demand.
const StationSheet = dynamic(() => import("@/components/planner/StationSheet").then((m) => m.StationSheet), {
  ssr: false,
});

/**
 * One button that shows the language you'd switch *to*. Two 44px segments
 * took a third of a phone's header width; this keeps the 44px target at a
 * quarter of that and leaves room for the hint line.
 */
function LangToggle() {
  const lang = useLangStore((s) => s.lang);
  const setLang = useLangStore((s) => s.setLang);
  const next = lang === "en" ? "th" : "en";
  return (
    <button
      data-lang-toggle
      onClick={() => setLang(next)}
      aria-label={`Switch language / เปลี่ยนภาษา: ${next.toUpperCase()}`}
      className="inline-flex h-11 min-w-11 items-center justify-center rounded-full border border-neutral-300 px-2.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
    >
      <span aria-hidden="true">{next.toUpperCase()}</span>
    </button>
  );
}

/**
 * Shown only while the device has no connection. A polite live region, so a
 * screen reader announces the change once without interrupting. Everything
 * but live times works offline, which the message makes clear.
 */
function OfflineBanner() {
  const offline = useArrivalsStore((s) => s.offline);
  const { t } = useT();
  return (
    <div role="status" aria-live="polite">
      {offline && (
        <div className="flex items-center gap-2 border-b border-neutral-200 bg-neutral-100 px-4 py-2 text-xs text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
          <WifiOff size={14} className="shrink-0" aria-hidden="true" />
          {t.offlineBadge}
        </div>
      )}
    </div>
  );
}

/** Closer than this, the answer is to walk. */
const WALK_ONLY_METERS = 800;

function walkable(from: { lat: number; lon: number }, to: { lat: number; lon: number }): boolean {
  return haversineMeters([from.lat, from.lon], [to.lat, to.lon]) <= WALK_ONLY_METERS;
}

/**
 * `children` is the page's server-rendered, screen-reader-only SEO block
 * (`SeoContent`). It arrives as a prop rather than an import so that its data
 * (every line, every curated route, a pathfinding run per route pair) is built
 * once at build time and never ships in, or runs in, the browser bundle.
 */
export function HomeClient({
  children,
  networkSvg,
}: {
  children?: React.ReactNode;
  /** Build-time SVG of the network, painted before the map's JS arrives. */
  networkSvg?: string;
}) {
  const [resume, setResume] = useState<ReturnType<typeof previousTrip>>(null);
  const [start, setStart] = useState<Station | null>(null);
  const [destination, setDestination] = useState<Station | null>(null);
  const [recentTrips, setRecentTrips] = useState<{ from: string; to: string }[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Station sheet, and the browser-back layer that closes it.
  const [stationSheet, setStationSheet] = useState<Station | null>(null);
  // Which end of the trip the search is choosing, if it is open.
  const [field, setField] = useState<SearchField | null>(null);
  // The start came from the device's position, so the walk to it is part of
  // the trip however long, and it moves when the destination does.
  const [fromMe, setFromMe] = useState(false);
  const [selected, setSelected] = useState(0);
  const [focusStation, setFocusStation] = useState<Station | null>(null);
  // The place a route ends (or starts) at. Kept beside the station so the last
  // walk can be shown and measured, and cleared when a plain station is picked.
  const [startPlace, setStartPlace] = useState<Place | null>(null);
  const [destinationPlace, setDestinationPlace] = useState<Place | null>(null);
  // The map chunk and its first tiles are the slowest part of a cold load;
  // until the map reports first paint, the header and the build-time SVG
  // network carry the screen, with a thin indeterminate bar above them.
  // Which map has painted ("standard" / "google"), so a switch shows the
  // build-time network again until the new map reports first paint.
  const [loadedMap, setLoadedMap] = useState<"standard" | "google" | null>(null);
  // The map mounts once saved settings are in, so a rider who chose Google
  // never sees the default map mount and tear down first.
  const settingsReady = useSettingsStore((s) => s.restored);
  // Google needs the network and a working key. When it cannot load the page
  // falls back to the offline MapLibre map and says so, rather than leaving a
  // grey tile; the fallback holds for the rest of the visit.
  const [googleFailed, setGoogleFailed] = useState(false);
  const [startedOffline] = useState(() => typeof navigator !== "undefined" && !navigator.onLine);
  // PWA shortcut / shared link asked for "route from where I am"; resolved
  // once geolocation settles, never from a guessed position.
  const [nearRequested, setNearRequested] = useState(false);

  useBackLayer(Boolean(stationSheet || (sheetOpen && start && destination)), () => {
    setStationSheet(null);
    setSheetOpen(false);
  });

  // Recent trips (localStorage)
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("bts:trips:v1") || "[]");
      /* eslint-disable-next-line react-hooks/set-state-in-effect */
      if (Array.isArray(raw)) setRecentTrips(raw.filter(tr => tr && stationsByCode.has(tr.from) && stationsByCode.has(tr.to)).slice(0, 8));
    } catch {}
  }, []);
  useEffect(() => {
    if (!start || !destination) return;
    const entry = { from: start.code, to: destination.code };
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setRecentTrips((prev) => {
      const filtered = prev.filter((t) => !(t.from === entry.from && t.to === entry.to));
      const next = [entry, ...filtered].slice(0, 8);
      try { localStorage.setItem("bts:trips:v1", JSON.stringify(next)); } catch {}
      return next;
    });
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [start?.code, destination?.code]);
  const { position, settled: fix, error: geoError } = useGeolocation();
  const closest = useMemo(() => fix && nearestStation(fix.lat, fix.lon), [fix]);
  const farAway = Boolean(closest && closest.meters > MAX_RAIL_WALK);
  const settled = farAway || geoError ? null : fix;
  const tracking = !farAway && !geoError ? position : null;
  const [remotePlace, setRemotePlace] = useState<string | null>(null);
  const { lang, t } = useT();

  useEffect(() => {
    // Settings first: polling honours "pause live updates" and the offline
    // warm-up honours the data-saver choice. Both are cheap and local.
    restoreSettings();
    restoreLang();
    // The map comes first: the lines, the stations and the basemap get the
    // connection to themselves. Live times and the offline-map download start
    // once the first view is drawn (or after a short cap, so a hung basemap
    // host can't hold live times back for good).
    let cancelled = false;
    if (!navigator.onLine) startArrivalsPolling();
    void whenMapPainted(1500).then(() => {
      if (cancelled) return;
      startArrivalsPolling();
      scheduleOfflineWarm();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Theme, text size and motion apply to the whole page, so they live on
  // <html>. (app/layout.tsx sets theme and text size before first paint, so a
  // saved dark theme doesn't flash light.) Read from the store when the effect
  // runs - after restoreSettings() above, in the same commit - and re-applied
  // on every change, so the render-time defaults can never overwrite them.
  useEffect(() => {
    const apply = () => {
      const { textSize, theme, reduceMotion } = useSettingsStore.getState().settings;
      const root = document.documentElement;
      root.style.fontSize = textSize === 100 ? "" : `${textSize}%`;
      root.toggleAttribute("data-reduce-motion", reduceMotion);
      if (theme === "system") root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", theme);
    };
    apply();
    return useSettingsStore.subscribe(apply);
  }, []);
  const { showFare, fewerChanges, avoidWalking, unusedLines, walkSpeed, changeMinutes, mapProvider } =
    useSettingsStore((s) => s.settings);
  const { provider: activeMap, fellBack } = chooseMap({
    chosen: mapProvider,
    hasGoogleKey: googleMapsKey() !== "",
    startedOffline,
    googleFailed,
  });
  const useGoogle = activeMap === "google";
  const mapLoaded = loadedMap === activeMap;

  // The route lives in the URL (?from=N15&to=CEN) so a reload, a PWA
  // relaunch, or a shared link lands on the same route. Read once on mount;
  // after that the URL just mirrors state.
  const [urlRead, setUrlRead] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = stationsByCode.get(params.get("from") ?? "");
    const to = stationsByCode.get(params.get("to") ?? "");
    // One-time sync from the URL on mount. It can't be a lazy useState
    // initializer: the page is prerendered, where there's no URL to read,
    // and the header would then mismatch on hydration.
    /* eslint-disable react-hooks/set-state-in-effect */
    const saved = previousTrip();
    setResume(saved);
    const sharedLang = params.get("lang");
    if (sharedLang === "en" || sharedLang === "th") useLangStore.getState().setLang(sharedLang);
    if (from) {
      setStart(from);
      const name = params.get("fromName");
      const lat = Number(params.get("fromLat") ?? NaN);
      const lon = Number(params.get("fromLon") ?? NaN);
      if (name && Number.isFinite(lat) && Number.isFinite(lon)) {
        if (!withinRailWalk(from, { lat, lon })) { setRemotePlace(name); setStart(null); }
        else setStartPlace({ id: "shared-from", name, detail: "", kind: "place", lat, lon });
      }
    }
    if (from && to) setSheetOpen(saved?.from === from && saved.to === to);
    if (to && to.code !== from?.code) {
      setDestination(to);
      // A shared link can end at a place, not a station: restore the last
      // walk too instead of silently dropping it and rerouting to the station.
      const name = params.get("toName");
      const latRaw = params.get("toLat");
      const lonRaw = params.get("toLon");
      const lat = latRaw === null ? NaN : Number(latRaw);
      const lon = lonRaw === null ? NaN : Number(lonRaw);
      if (name && Number.isFinite(lat) && Number.isFinite(lon)) {
        if (!withinRailWalk(to, { lat, lon })) { setRemotePlace(name); setDestination(null); }
        else setDestinationPlace({ id: "shared", name, detail: "", kind: "place", lat, lon });
      }
    }
    if (params.get("near") === "1") setNearRequested(true);
    // Web Share Target: a maps link or coordinates shared into the installed
    // app becomes a route. The station is the nearest one to the pin; the pin
    // itself is kept as the destination place so the final walk is shown.
    if (!to) {
      const shared = `${params.get("title") ?? ""} ${params.get("text") ?? ""} ${params.get("url") ?? ""}`;
      const match =
        /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(shared) ??
        /[?&](?:q|query|destination|ll)=(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/.exec(shared);
      if (match) {
        const lat = Number(match[1]);
        const lon = Number(match[2]);
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          const near = nearestStation(lat, lon);
          if (near.meters > MAX_RAIL_WALK) { setRemotePlace(t.sharedPlace); setUrlRead(true); return; }
          setDestination(near.station);
          const name = (params.get("title") || params.get("text") || t.sharedPlace).trim().slice(0, 80);
          setDestinationPlace({ id: "shared", name, detail: "", kind: "place", lat, lon });
        }
      }
    }
    setUrlRead(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // Mount-only: deep links are read once, before the URL mirror starts.
    // `t.sharedPlace` is only the fallback name; the language itself is set
    // from the same URL above, so re-running on a language switch is wrong.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!urlRead) return;
    const params = new URLSearchParams(window.location.search);
    if (start) params.set("from", start.code);
    else params.delete("from");
    if (destination) params.set("to", destination.code);
    else params.delete("to");
    // `toName`/`toLat`/`toLon` belong to the current destination place; a
    // plain station selection must clear them or a reload would resurrect it.
    if (destinationPlace) {
      params.set("toName", destinationPlace.name);
      params.set("toLat", String(destinationPlace.lat));
      params.set("toLon", String(destinationPlace.lon));
    } else {
      params.delete("toName");
      params.delete("toLat");
      params.delete("toLon");
    }
    if (startPlace) {
      params.set("fromName", startPlace.name);
      params.set("fromLat", String(startPlace.lat));
      params.set("fromLon", String(startPlace.lon));
    } else {
      params.delete("fromName");
      params.delete("fromLat");
      params.delete("fromLon");
    }
    params.delete("near");
    const query = params.toString();
    // `history.state` carries the back-layer tags pushed by open sheets;
    // replaceState must keep them, or back would stop closing the top layer.
    const mirror = () =>
      window.history.replaceState(window.history.state, "", query ? `?${query}` : window.location.pathname);
    mirror();
    // Going back closes a layer and lands on an entry with an older query:
    // bring its address up to date, or a reload would lose the trip.
    window.addEventListener("popstate", mirror);
    return () => window.removeEventListener("popstate", mirror);
  }, [urlRead, start, destination, startPlace, destinationPlace]);

  // The dot follows every fix; anything that decides something for the rider
  // (nearest station, stop alerts) waits for `settled`, so a jittery fix can't
  // flip the destination station on the card.
  const nearest = settled ? closest : null;

  // Fill in the start from the position, as soon as it is trusted: a "route
  // from here" link, or a destination chosen before the first fix arrived.
  useEffect(() => {
    if (!nearRequested || !nearest || !settled || geoError) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    if (destination && walkable(settled, destinationPlace ?? destination)) {
      setNearRequested(false);
      return;
    }
    const origin = destination ? chooseStationForPlace(destination.code, settled).station : nearest.station;
    setStart(origin);
    setStartPlace(null);
    setFromMe(true);
    setNearRequested(false);
    if (destination) setSheetOpen(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [nearRequested, nearest, settled, destination, destinationPlace, geoError]);

  // The route is derived, not staged: as soon as both ends exist the path is
  // highlighted. There is no separate confirm step to get stuck on.
  const routeOptions = useMemo(
    () => ({ fewerChanges, avoidWalking, unusedLines, walkSpeed, changeMinutes }),
    [fewerChanges, avoidWalking, unusedLines, walkSpeed, changeMinutes],
  );
  const basePath = useMemo(
    () => (start && destination ? findPath(start.code, destination.code, routeOptions) : null),
    [start, destination, routeOptions],
  );
  const fares = useFares(basePath !== null);
  const options = useMemo(
    () => (start && destination ? findRouteOptions(start.code, destination.code, { base: routeOptions, fares }) : []),
    [start, destination, routeOptions, fares],
  );
  // A new trip (or new preferences) goes back to the recommended route.
  const tripKey = `${start?.code}|${destination?.code}|${JSON.stringify(routeOptions)}`;
  const [shownTrip, setShownTrip] = useState(tripKey);
  if (shownTrip !== tripKey) {
    setShownTrip(tripKey);
    setSelected(0);
  }
  // The recommended route keeps its identity when fares arrive, so the map
  // does not redraw and re-fit for nothing.
  const path = selected === 0 ? basePath : (options[selected]?.path ?? basePath);
  // When the destination was picked as a place, the trip ends with a walk from
  // the station chosen for it (lib/place-station.ts) to the place itself.
  const finalWalk = useMemo<FinalWalk | null>(() => {
    if (!destination || !destinationPlace || !withinRailWalk(destination, destinationPlace)) return null;
    const meters = haversineMeters(
      [destination.lat, destination.lon],
      [destinationPlace.lat, destinationPlace.lon],
    );
    return {
      from: { lat: destination.lat, lon: destination.lon },
      to: { lat: destinationPlace.lat, lon: destinationPlace.lon },
      meters,
      minutes: walkEstimate(meters, walkSpeed),
      name: destinationPlace.name,
    };
  }, [destination, destinationPlace, walkSpeed]);
  // The straight estimate above paints at once; when Google answers, the
  // same walk is redrawn along the actual footpath and the distance/time
  // become Google's. Without a key, offline, or on any error the hook stays
  // null and the honest straight line is what everyone sees.
  const walkingRoute = useWalkingRoute(finalWalk);
  const shownFinalWalk = useMemo<FinalWalk | null>(() => {
    if (!finalWalk) return null;
    if (!walkingRoute) return finalWalk;
    return { ...finalWalk, path: walkingRoute.path, meters: walkingRoute.meters, minutes: walkingRoute.minutes };
  }, [finalWalk, walkingRoute]);
  const firstWalk = useMemo<FinalWalk | null>(() => {
    const origin = startPlace ?? (fromMe ? settled : null);
    if (!start || !origin) return null;
    const meters = haversineMeters([start.lat, start.lon], [origin.lat, origin.lon]);
    // A start picked by hand while standing somewhere else is being planned
    // from elsewhere: no walk from here belongs to it.
    if (meters < 40 || meters > MAX_RAIL_WALK) return null;
    return {
      from: { lat: origin.lat, lon: origin.lon },
      to: { lat: start.lat, lon: start.lon },
      meters,
      minutes: walkEstimate(meters, walkSpeed),
      name: stationName(start, lang),
    };
  }, [start, settled, startPlace, fromMe, walkSpeed, lang]);
  // Door-to-door time: the same helper as the route sheet, so the dock and the
  // sheet cannot disagree.
  const firstLeg = path ? firstRideLeg(path) : null;
  const firstArrivals = useArrivals(firstLeg?.station.code ?? null);
  const timing = path
    ? tripTiming(path, firstArrivals.data, firstArrivals.now, {
        accessMinutes: firstWalk?.minutes,
        egressMinutes: shownFinalWalk?.minutes,
      })
    : null;
  const totalMinutes = timing?.totalMinutes ?? 0;

  // No route, but only because of lines turned off for routes: say which.
  const blockedBy = useMemo(
    () => (start && destination && !path ? linesInTheWay(start.code, destination.code, routeOptions) : []),
    [start, destination, path, routeOptions],
  );
  const fareLine = showFare ? fareText(t, computeFare(path, fares)) : "";

  const handleSetStart = (station: Station, place?: Place) => {
    setRemotePlace(null);
    tapFeedback();
    setStart(station);
    setStartPlace(place ?? null);
    setFromMe(false);
    setNearRequested(false);
    if (destination?.code === station.code) {
      setDestination(null);
      setDestinationPlace(null);
    } else if (destination) {
      setSheetOpen(true);
    }
  };

  const handleSetDestination = (station: Station, place?: Place) => {
    // With no start of the rider's own choosing, they are starting from here.
    setRemotePlace(null);
    const automatic = !start || fromMe;
    if (!automatic && start.code === station.code) return;
    tapFeedback();
    setDestination(station);
    setDestinationPlace(place ?? null);
    if (!automatic) {
      setSheetOpen(true);
    } else if (settled && walkable(settled, place ?? station)) {
      // Already there: a train would take the rider away and bring them back.
      setStart(null);
      setStartPlace(null);
      setNearRequested(false);
      setSheetOpen(false);
    } else if (settled) {
      setStart(chooseStationForPlace(station.code, settled, routeOptions).station);
      setStartPlace(null);
      setFromMe(true);
      setSheetOpen(true);
    } else if (farAway || geoError) {
      setStart(null);
      setFromMe(false);
      setSheetOpen(false);
      setNearRequested(false);
    } else {
      setNearRequested(true);
    }
  };

  /** A searched place becomes the destination, through the station that gets there soonest. */
  const goToPlace = (place: Place) => {
    // Beside the place already, the station shown is simply its nearest: any
    // "best to ride to" from here would be a round trip.
    const origin =
      start && !fromMe ? start : settled && !walkable(settled, place) ? nearestStation(settled.lat, settled.lon).station : null;
    const choice = chooseStationForPlace(origin?.code ?? null, place, routeOptions);
    if (choice.meters > MAX_RAIL_WALK) { setRemotePlace(place.name); return; }
    handleSetDestination(choice.station, place);
  };

  const startAtPlace = (place: Place) => {
    const choice = chooseStationForPlace(destination?.code ?? null, place, routeOptions);
    if (choice.meters > MAX_RAIL_WALK) { setRemotePlace(place.name); return; }
    handleSetStart(choice.station, place);
  };

  const startHere = () => {
    if (!settled) return;
    tapFeedback();
    const origin = destination ? chooseStationForPlace(destination.code, settled, routeOptions) : null;
    const station = origin?.station ?? nearestStation(settled.lat, settled.lon).station;
    setStart(station);
    setStartPlace(null);
    setFromMe(true);
    setNearRequested(false);
    if (destination) setSheetOpen(true);
    // Open the station card too, so the rider can see its live trains before
    // choosing where to go. Not over a route: it would fight its framing.
    else setFocusStation({ ...station });
  };

  // Tapping a station only opens its info card (a MapLibre popup). It never
  // mutates route state - routes change through the card's buttons or the
  // header chips. Dismissing the sheet keeps the card visible.
  const handleSelectStation = () => {
    setSheetOpen(false);
  };

  const handleStationOpen = (station: Station) => {
    setRemotePlace(null);
    setSheetOpen(false);
    setField(null);
    setStationSheet(station);
  };

  const clearRoute = () => {
    setRemotePlace(null);
    setResume(null);
    endTrip();
    setStart(null);
    setDestination(null);
    setStartPlace(null);
    setDestinationPlace(null);
    setSheetOpen(false);
    setFromMe(false);
    setNearRequested(false);
  };

  // A fresh object each time so picking the same station twice still
  // re-triggers the map's fly-to/open-card effect.
  const handleSearchSelect = (station: Station) => {
    setFocusStation({ ...station });
    setSheetOpen(false);
  };

  const swapRoute = () => {
    setStart(destination);
    setDestination(start);
    setStartPlace(destinationPlace);
    setDestinationPlace(startPlace);
    setFromMe(false);
  };

  const walkOnly =
    !start && destination && settled && walkable(settled, destinationPlace ?? destination)
      ? haversineMeters([settled.lat, settled.lon], [(destinationPlace ?? destination).lat, (destinationPlace ?? destination).lon])
      : null;

  const panelState: RoutePanelState | null = useMemo(() => {
    if (start && destination) return { mode: "route", start, destination, path, blockedBy, finalWalk: shownFinalWalk, firstWalk };
    return null;
  }, [start, destination, path, blockedBy, shownFinalWalk, firstWalk]);

  const startCode = start?.code ?? null;
  const destinationCode = destination?.code ?? null;
  const hasRoute = start !== null && destination !== null;
  const planning = start !== null || destination !== null;
  const stopAlert = useStopAlert(path, geoError ? null : settled);

  const locating = nearRequested && !geoError && !farAway && !settled;
  const th = lang === "th";
  const gpsHint = !settingsReady ? null : farAway
    ? th ? "คุณอยู่ไกลจากรถไฟฟ้า เลือกสถานีต้นทางในกรุงเทพฯ" : "You’re far from the rail network. Choose a starting station in Bangkok."
    : geoError === "denied" || geoError === "unsupported"
      ? th ? "เลือกสถานีต้นทางเองได้โดยไม่ใช้ตำแหน่ง" : "Location is off. Pick a starting station to plan your trip."
      : geoError ? th ? "สัญญาณ GPS อ่อน เลือกสถานีต้นทางได้" : "Weak GPS signal. You can choose a station instead." : null;
  const fromLabel = start
    ? fromMe && settled && withinRailWalk(start, settled)
      ? `${t.myLocation} · ${stationName(start, lang)}`
      : (startPlace?.name ?? stationName(start, lang))
    : locating
      ? t.findingYou
      : null;
  const toLabel = destination ? (destinationPlace?.name ?? stationName(destination, lang)) : null;

  return (
    <div className="bt-mobile flex flex-1 flex-col">
      <a
        href="#map"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[2000] focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-neutral-900 focus:shadow-lg dark:focus:bg-neutral-900 dark:focus:text-white"
      >
        {t.skipToMap}
      </a>
      <header className="shrink-0 border-b border-neutral-200 py-1 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[max(0.25rem,env(safe-area-inset-top))] dark:border-neutral-800">
        {planning ? (
          <>
            <h1 className="sr-only">{t.appTitle}</h1>
            <TripBar
              from={fromLabel}
              to={toLabel}
              onFrom={() => setField("from")}
              onTo={() => setField("to")}
              onSwap={swapRoute}
              canSwap={planning}
              onClear={clearRoute}
            />
          </>
        ) : (
          <div className="flex min-h-12 items-center gap-1">
            <svg className="bt-brand" viewBox="0 0 36 36" aria-hidden="true">
              <rect width="36" height="36" rx="11" fill="#204bc6"/>
              <path d="M9 27V16a6 6 0 0 1 6-6h12M9 25l15-15" stroke="white" strokeWidth="3.2" fill="none" strokeLinecap="round"/>
              <circle cx="9" cy="26" r="3.7" fill="#ffcb59"/><circle cx="26" cy="10" r="3.7" fill="white"/>
            </svg>
            <h1 className="min-w-0 flex-1 truncate px-1 text-lg font-bold tracking-tight">{t.appTitle}</h1>
            <LangToggle />
            <SettingsMenu />
          </div>
        )}
      </header>

      <OfflineBanner />
      {/* Only once the app has been useful: a first visit has one job. */}
      {recentTrips.length > 0 && !planning && <InstallHint />}
      <StopAlertBanner alert={stopAlert} />

      <main id="map" tabIndex={-1} aria-label={t.mapRegion} className="relative isolate flex-1 overflow-hidden overflow-clip outline-none">
        {!mapLoaded && (
          <div
            role="progressbar"
            aria-label={t.loadingMap}
            className="pointer-events-none absolute inset-x-0 top-0 z-[1001] h-0.5 overflow-hidden bg-neutral-200 dark:bg-neutral-800"
          >
            <div className="h-full w-1/3 animate-[progress-slide_1.1s_ease-in-out_infinite] bg-green-700" />
          </div>
        )}
        {/* Painted from the build-time HTML, so the network is visible
            before any map JS runs. Removed once the map reports first paint. */}
        {networkSvg && !mapLoaded && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 [&>svg]:h-full [&>svg]:w-full"
            dangerouslySetInnerHTML={{ __html: networkSvg }}
          />
        )}
        {fellBack && (
          <div role="status" className="absolute left-14 right-2 top-14 z-[1002] flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 shadow-md dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
            <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            {t.googleUnavailable}
          </div>
        )}
        {!settingsReady ? null : useGoogle ? (
          <GoogleTransitMap
            onSelectStation={handleSelectStation}
            onStationOpen={(typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches) ? handleStationOpen : undefined}
            onSetStart={handleSetStart}
            onSetDestination={handleSetDestination}
            startCode={startCode}
            destinationCode={destinationCode}
            path={path}
            finalWalk={shownFinalWalk}
            firstWalk={firstWalk}
            pathOptions={routeOptions}
            userPosition={tracking}
            focusStation={focusStation}
            sheetOpen={sheetOpen && hasRoute}
            onLoad={() => setLoadedMap("google")}
            onError={() => setGoogleFailed(true)}
          />
        ) : (
          <TransitMap
            onSelectStation={handleSelectStation}
            onStationOpen={(typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches) ? handleStationOpen : undefined}
            onSetStart={handleSetStart}
            onSetDestination={handleSetDestination}
            startCode={startCode}
            destinationCode={destinationCode}
            path={path}
            finalWalk={shownFinalWalk}
            firstWalk={firstWalk}
            pathOptions={routeOptions}
            userPosition={tracking}
            focusStation={focusStation}
            sheetOpen={sheetOpen && hasRoute}
            onLoad={() => setLoadedMap("standard")}
          />
        )}

        {/* Not over a route: the sheet names its lines, and the space is the map's. */}
        {!hasRoute && <MapLegend />}
      </main>

      {!stationSheet && !(sheetOpen && hasRoute) && (
        <section className="bt-plan" aria-label={th ? "วางแผนเดินทาง" : "Plan a trip"}>
          {remotePlace && <p role="status" className="bt-notice">{remotePlace} · {th ? "ไกลจากสถานีเกินไป เลือกสถานีที่อยู่ใกล้แทน" : "Too far to walk from rail. Choose a nearby station instead."}</p>}
          {!hasRoute && gpsHint && <p className="bt-notice" role="status"><MapPin size={17}/>{gpsHint}</p>}
          {walkOnly !== null && <p className="bt-notice" role="status">{t.walkOnly(distanceLabel(walkOnly, lang))}</p>}
          {hasRoute ? (
            <button className="bt-primary" onClick={() => setSheetOpen(true)}>
              {t.viewRoute}
              {path && <span data-testid="header-fare">{[t.aboutMinutes(totalMinutes), fareLine].filter(Boolean).join(" · ")}</span>}
              <ArrowRight size={19}/>
            </button>
          ) : destination ? (
            <button className="bt-primary" onClick={() => setField("from")}>
              {locating ? t.findingYou + " · " : ""}{t.chooseStart}<ArrowRight size={19}/>
            </button>
          ) : (
            <button className="bt-search" onClick={() => setField("to")} aria-label={t.whereTo + " " + t.searchStations}>
              <Search size={23} strokeWidth={2.3}/>
              <span><strong>{t.whereTo}</strong><small>{th ? "สถานี โรงแรม และสถานที่ท่องเที่ยว" : "Stations, hotels and landmarks"}</small></span>
              <ArrowRight size={20}/>
            </button>
          )}
          {!planning && resume && <button className="bt-near" onClick={() => {
            setStart(resume.from);
            setDestination(resume.to);
            setSheetOpen(true);
          }}><Navigation size={18}/><span>{th ? "เดินทางต่อ" : "Resume rail trip"}<small>{stationName(resume.from,lang)} → {stationName(resume.to,lang)}</small></span><ChevronRight size={17}/></button>}
          {!planning && !resume && nearest && (
            <button className="bt-near" onClick={startHere} aria-label={t.nearest + ": " + stationName(nearest.station, lang) + " — " + t.startRoute}>
              <Navigation size={18} fill="currentColor"/>
              <span><strong>{stationName(nearest.station, lang)}</strong> · {shownCode(nearest.station)}
                <small>{lineName(nearest.station.lines[0].line, lang)} · {stationName(nearest.station, th ? "en" : "th")}</small>
              </span>
              {distanceLabel(nearest.meters, lang)}<ChevronRight size={17}/>
            </button>
          )}
          {!planning && <MobileNav
            trips={recentTrips}
            onStation={handleSearchSelect}
            onAirport={handleSetDestination}
            onPlace={goToPlace}
            onTrip={(from, to) => {
              setNearRequested(false);
              setFromMe(false);
              setStartPlace(null);
              setDestinationPlace(null);
              setStart(from);
              setDestination(to);
              setSheetOpen(true);
            }}
          />}
        </section>
      )}
      <StationSearch
        field={field}
        onClose={() => setField(null)}
        onMyLocation={field === "from" && settled ? startHere : undefined}
        onShowStation={handleSearchSelect}
        onSelectStation={(station) => (field === "from" ? handleSetStart(station) : handleSetDestination(station))}
        onSelectPlace={(place) => (field === "from" ? startAtPlace(place) : goToPlace(place))}
      />

      {sheetOpen && panelState && <RoutePanel
        key={startCode + "/" + destinationCode + "/" + selected}
        manageHistory={false}
        state={panelState}
        userPosition={settled}
        stopAlert={stopAlert}
        options={options}
        selected={selected}
        onSelectOption={setSelected}
        onClose={() => setSheetOpen(false)}
        onFocusStation={(station) => setFocusStation({ ...station })}
        onUseLines={(lines) =>
          useSettingsStore.getState().update({ unusedLines: unusedLines.filter((l) => !lines.includes(l)) })
        }
      />}
      {stationSheet && (
        <StationSheet
          station={stationSheet}
          onClose={() => setStationSheet(null)}
          startCode={startCode}
          destinationCode={destinationCode}
          onSetStart={(station) => { setStationSheet(null); handleSetStart(station); }}
          onSetDestination={(station) => { setStationSheet(null); handleSetDestination(station); }}
        />
      )}
      {children}
    </div>
  );
}
