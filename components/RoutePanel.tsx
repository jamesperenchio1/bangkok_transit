"use client";

import { useSettingsStore } from "@/lib/settings-store";
import { fareText } from "@/lib/fare-text";
import { computeFare, newFare } from "@/lib/fares";
import type { RouteOption } from "@/lib/itinerary";
import { goSteps } from "@/lib/go-steps";
import { previousTrip, stepId, endTrip } from "@/lib/journey-memory";
import { JourneyDiagram } from "./planner/JourneyDiagram";
import { GoView } from "@/components/GoView";
import { useFares } from "@/lib/use-fares";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X, MapPin, ArrowRight, ChevronDown, ChevronUp, Share2, Footprints } from "lucide-react";
import { scheduleNow, headwayLabel } from "@/lib/bts-schedule";
import { useStationSchedule, useArrivals } from "@/lib/use-arrivals";
import {
  arrivalClockTime,
  minutesLabel,
  trainEtaMinutes,
  upcomingTrains,
  updatedAgoLabel,
} from "@/lib/format-eta";
import { shownCode, type LineKey, type Station } from "@/data/stations";
import type { PathResult } from "@/lib/transit-graph";
import type { GeoPosition } from "@/lib/use-geolocation";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { stationName, useT } from "@/lib/i18n";
import { distanceLabel } from "@/lib/nearest-station";
import { firstRideLeg, tripTiming } from "@/lib/trip-time";
import { clockLabel, headwayMinutes } from "@/lib/service-hours";
import { StopAlertControl } from "@/components/StopAlertControl";
import { ReportIssue } from "@/components/ReportIssue";
import type { FinalWalk } from "@/lib/place-station";
import type { StopAlert } from "@/lib/use-stop-alert";
import { useBackLayer } from "@/lib/use-back-layer";

function directionsUrl(
  origin: { lat: number; lon: number },
  destination: { lat: number; lon: number },
  mode: "transit" | "walking" = "transit",
) {
  return `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lon}&destination=${destination.lat},${destination.lon}&travelmode=${mode}`;
}

function GoogleMapsLink({ href }: { href: string }) {
  const { t } = useT();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 underline underline-offset-2 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
    >
      <MapPin size={14} aria-hidden="true" />
      {t.googleMaps}
    </a>
  );
}

// Walking between platforms and boarding the next train is one change.
function effectiveChanges(path: PathResult) {
  return Math.max(0, goSteps(path).filter(step => step.kind === "ride").length - 1);
}

// Remembered for the session: a rider who expanded the stops once usually
// wants them expanded on the next trip too.
let showAllStops = false;

// The sheet's three resting places, as a percentage of the viewport height.
// "Closed" is the sheet translated fully off the bottom edge (translate-y-full).
const HALF_SNAP = 60;
const TALL_SNAP = 92;
// Drag distances that change a snap on release. A pull this far down is a
// deliberate dismissal, not a wobble while scrolling.
const CLOSE_DRAG_PX = 96;
const HALF_FROM_TALL_PX = 48;
const TALL_DRAG_PX = 24;
// px/ms: a short, fast pull counts even when it never travels far.
const FLICK_PX_PER_MS = 0.5;
// A pointer that moved less than this was a tap on the grabber, not a drag.
const DRAG_SLOP_PX = 6;
/** Past this, on foot in Bangkok heat is a choice worth questioning. */
const LONG_WALK_METERS = 1500;

export type RoutePanelState = {
  mode: "route";
  start: Station;
  destination: Station;
  path: PathResult | null;
  /** When there is no path only because of lines turned off for routes: those lines. */
  blockedBy?: LineKey[];
  /** The walk from the last station to a destination picked as a place. */
  finalWalk?: FinalWalk | null;
  firstWalk?: FinalWalk | null;
};

export interface RoutePanelProps {
  manageHistory?: boolean;
  state: RoutePanelState | null;
  userPosition: GeoPosition | null;
  stopAlert: StopAlert;
  onClose: () => void;
  /** Tapping a stop in the list shows it on the map, keeping the sheet open. */
  onFocusStation?: (station: Station) => void;
  /** Turn lines back on for routes (the one-tap fix when they are what is in the way). */
  onUseLines?: (lines: LineKey[]) => void;
  /** The routes to choose between, when there is more than one. */
  options?: RouteOption[];
  selected?: number;
  onSelectOption?: (index: number) => void;
}

export function RoutePanel({ manageHistory = true, state, userPosition, stopAlert, onClose, onFocusStation, onUseLines, options = [], selected = 0, onSelectOption }: RoutePanelProps) {
  const open = state !== null;
  const { lang, t } = useT();
  const settings = useSettingsStore((s) => s.settings);
  const [activeRide, setActiveRide] = useState(0);
  const [map, setMap] = useState(false);
  const [saved, setSaved] = useState(() => {
    const trip = previousTrip();
    return trip && trip.from === state?.start && trip.to === state.destination ? trip.step : null;
  });
  const [going, setGoing] = useState(Boolean(saved));
  const fares = useFares(!!state?.path);
  const headingRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(showAllStops);
  const [shareState, setShareState] = useState<"idle" | "shared" | "failed">("idle");
  const [tall, setTall] = useState(false);
  // Live drag state. `dragY` is how far the sheet is pushed below its snap,
  // `dragMax` how tall it is (px) while a drag pulls it up. Both rest at 0 /
  // null when the sheet is sitting on a snap.
  const [dragY, setDragY] = useState(0);
  const [dragMax, setDragMax] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    id: number;
    startY: number;
    lastY: number;
    lastT: number;
    velocity: number;
    moved: number;
    base: number;
    /** Whether the drag began on the grabber, whose click must be suppressed after it. */
    fromGrabber: boolean;
  } | null>(null);
  // A drag that ended over the grabber also fires its click; that click must
  // not then toggle the sheet as if it had been tapped.
  const suppressClickRef = useRef(false);
  const listId = useId();
  // Latest onClose without re-running the focus effect on every parent render.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Hardware/gesture back closes the sheet before it leaves the page.
  useBackLayer(open && manageHistory, onClose);

  // A non-modal dialog: on open, move focus to its heading so keyboard and
  // screen-reader users land on the route; on close, hand focus back to
  // whatever opened it. Escape closes.
  useEffect(() => {
    if (!open) return;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const target = returnFocusRef.current;
      if (target?.isConnected) target.focus();
    };
  }, [open]);

  // Closing (however it happened) always drops a drag in progress, so a sheet
  // reopened later never comes back half-pulled.
  useEffect(() => {
    if (open) return;
    dragRef.current = null;
    /* eslint-disable-next-line react-hooks/set-state-in-effect */
    setDragging(false);
    setDragY(0);
    setDragMax(null);
  }, [open]);

  /**
   * Drag from the grabber (or anywhere on the header that is not a control).
   * The sheet follows the finger, grows towards the tall snap when pulled up
   * (rubber-banding past it), and settles on a snap when released.
   */
  const onDragStart = (e: React.PointerEvent<HTMLElement>) => {
    if (!open) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    // Share/close live in the header: a press on a control is that control's,
    // not the sheet's. The grabber is a button too, and is the one exception.
    const control = (e.target as HTMLElement).closest("button, a, input, select, textarea");
    if (control && !control.hasAttribute("data-sheet-grabber")) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    const now = performance.now();
    dragRef.current = {
      id: e.pointerId,
      startY: e.clientY,
      lastY: e.clientY,
      lastT: now,
      velocity: 0,
      moved: 0,
      // What is actually on screen, which for a short route is less than the
      // snap's maximum: pulling up then grows from there, not from the cap.
      base: sheet.getBoundingClientRect().height,
      fromGrabber: Boolean((e.target as HTMLElement).closest("[data-sheet-grabber]")),
    };
    // Keep receiving moves even when the finger leaves the handle, and let the
    // browser keep the gesture instead of turning it into a scroll.
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    setDragY(0);
    setDragMax(null);
  };

  const onDragMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    const dy = e.clientY - drag.startY;
    const now = performance.now();
    const dt = now - drag.lastT;
    if (dt > 0) {
      // Smoothed, so one jittery sample cannot turn a slow drag into a flick.
      drag.velocity = drag.velocity * 0.6 + ((e.clientY - drag.lastY) / dt) * 0.4;
      drag.lastY = e.clientY;
      drag.lastT = now;
    }
    drag.moved = Math.max(drag.moved, Math.abs(dy));
    if (dy > 0) {
      // Downwards the sheet slides; its height stays at the snap's.
      setDragY(dy);
      setDragMax(null);
      return;
    }
    // Upwards it grows towards the tall snap. Past that it gives way by a
    // third, so the pull feels elastic rather than blocked.
    const tallPx = Math.round(window.innerHeight * (TALL_SNAP / 100));
    const wanted = drag.base - dy;
    setDragY(0);
    setDragMax(wanted <= tallPx ? wanted : tallPx + (wanted - tallPx) / 3);
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== e.pointerId) return;
    dragRef.current = null;
    const dy = e.clientY - drag.startY;
    const flickDown = drag.velocity > FLICK_PX_PER_MS;
    const flickUp = drag.velocity < -FLICK_PX_PER_MS;
    if (drag.fromGrabber && drag.moved > DRAG_SLOP_PX) suppressClickRef.current = true;
    setDragging(false);
    setDragY(0);
    setDragMax(null);
    if (cancelled) return;
    if (dy > CLOSE_DRAG_PX || (flickDown && dy > HALF_FROM_TALL_PX)) {
      onCloseRef.current();
    } else if (tall && (dy > HALF_FROM_TALL_PX || (flickDown && dy > 0))) {
      // From the tall snap even a short pull down drops back to half: the sheet
      // is already covering most of the screen, so that is the way out.
      setTall(false);
    } else if (dy < -TALL_DRAG_PX || (flickUp && dy < 0)) {
      setTall(true);
    }
  };

  const from = state ? stationName(state.start, lang) : "";
  const to = state ? (state.finalWalk?.name ?? stationName(state.destination, lang)) : "";
  const changes = state?.path ? effectiveChanges(state.path) : 0;
  const finalWalk = state?.finalWalk ?? null;
  const firstWalk = state?.firstWalk ?? null;
  // The wait for the first train is part of door-to-door time. Exactly one
  // place adds it (lib/trip-time.ts) so the header, the sheet and the live
  // next-train line below can never disagree.
  const firstLeg = state?.path ? firstRideLeg(state.path) : null;
  const firstArrivals = useArrivals(firstLeg?.station.code ?? null);
  const timing = state?.path
    ? tripTiming(state.path, firstArrivals.data, firstArrivals.now, {
        accessMinutes: firstWalk?.minutes,
        egressMinutes: finalWalk?.minutes,
      })
    : null;
  // One total, walks and wait included, for every place a time is shown.
  const totalMinutes = timing?.totalMinutes ?? 0;
  const arriveAt = timing ? clockAt(firstArrivals.now + totalMinutes * 60_000, lang) : "";
  const route = state?.path;
  const steps = useMemo(() => route ? goSteps(route, firstWalk, finalWalk) : [], [route, firstWalk, finalWalk]);
  const rides = steps.flatMap((step) => (step.kind === "ride" ? [step] : []));
  const firstRide = rides[0];
  const board = firstRide?.stations[0];
  const alight = firstRide?.stations.at(-1);
  const alt = lang === "th" ? "en" : "th";
  const totalWalkMeters = (state?.path?.walkMeters ?? 0) + (finalWalk?.meters ?? 0) + (firstWalk?.meters ?? 0);
  const summary = state?.path
    ? [
        t.stops(state.path.stops),
        t.changes(changes),
        totalWalkMeters > 0 ? t.walk(distanceLabel(totalWalkMeters, lang)) : "",
        t.aboutMinutes(totalMinutes),
        timing?.waitMinutes != null ? t.expectedWait(timing.waitMinutes) : t.waitUnknown,
        fareText(t, computeFare(state.path, fares)),
      ].filter(Boolean).join(", ")
    : state
      ? state.blockedBy?.length
        ? t.noRouteLinesOff(state.blockedBy.map((l) => lineName(l, lang)).join(", "))
        : t.noRoute
      : "";

  const legs = state?.path?.legs ?? [];
  const lastIndex = legs.length - 1;
  // Long trips hide the uneventful middle, but always keep the first stop
  // after boarding and the stop before the destination so the route still
  // reads as a journey rather than a list.
  const collapsible = !!state?.path && state.path.stops > 8 && lastIndex > 3;
  const hidden = legs.map(() => false);
  if (collapsible && !expanded) {
    for (let i = 2; i <= lastIndex - 2; i++) {
      const leg = legs[i];
      if (leg.mode === "walk" || leg.isChange) continue;
      hidden[i] = true;
    }
  }

  // The height it is resting at, or the live height a drag is pulling it to.
  const sheetMaxHeight: string | number =
    dragMax !== null ? dragMax : tall ? `${TALL_SNAP}dvh` : `${HALF_SNAP}dvh`;

  return (
    <>
      {state && rides.length > 0 && (
        <JourneyDiagram activeRide={going ? activeRide : 0} rides={rides} position={going ? userPosition : null} map={map} toggle={() => setMap(!map)}/>
      )}
      {/* Always mounted so assistive tech reliably announces the change. */}
      <p className="sr-only" role="status" lang={lang}>
        {state ? t.routeFound(from, to, summary) : ""}
      </p>
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="false"
        aria-label={open ? t.routeDialog(from, to) : undefined}
        className={`fixed inset-x-0 bottom-0 z-50 rounded-t-2xl pb-[env(safe-area-inset-bottom)] border-t border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-neutral-900 ${
          open ? "translate-y-0" : "translate-y-full"
        }`}
        style={{
          height: rides.length && !map ? sheetMaxHeight : undefined,
          maxHeight: sheetMaxHeight,
          // A drag must track the finger exactly; resting snaps animate.
          transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          transition: dragging
            ? "none"
            : "transform 200ms var(--ease-out), translate 200ms var(--ease-out), max-height 200ms var(--ease-out)",
        }}
        aria-hidden={!open}
        // Closed it is off-screen but still in the DOM: keep its buttons out of
        // the tab order and away from assistive tech entirely.
        inert={!open}
      >
        {state?.mode === "route" && (
          <div
            className="flex max-h-full flex-col overflow-y-auto overscroll-contain"
            style={{ maxHeight: sheetMaxHeight, height: rides.length && !map ? "100%" : undefined }}
          >
            {/* A visible grabber that is also a real button: tapping gives
                keyboard and switch users the same taller sheet as a drag.
                Dragging it (or the header) moves the sheet; `touch-action:
                none` here only, so the body below still scrolls by touch. */}
            <button
              type="button"
              data-sheet-grabber
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                setTall((v) => !v);
              }}
              aria-expanded={tall}
              aria-label={tall ? t.collapseSheet : t.expandSheet}
              // 44px to touch, 28px of layout: the extra laps into the header's padding.
              className="relative z-20 -mb-4 flex h-11 w-full shrink-0 touch-none items-start justify-center pt-3"
              onPointerDown={onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={(e) => endDrag(e, false)}
              onPointerCancel={(e) => endDrag(e, true)}
            >
              <span aria-hidden="true" className="h-1 w-10 rounded-full bg-neutral-300 dark:bg-neutral-700" />
            </button>
            <div
              className="sticky top-0 z-10 border-b border-neutral-200 bg-white/95 px-4 pt-3 pb-2.5 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/95"
              onPointerDown={onDragStart}
              onPointerMove={onDragMove}
              onPointerUp={(e) => endDrag(e, false)}
              onPointerCancel={(e) => endDrag(e, true)}
            >
              <div className="flex items-start justify-between gap-2">
                <div ref={headingRef} tabIndex={-1} className="min-w-0 outline-none">
                  <p
                    className="flex items-center gap-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-400"
                    lang={lang}
                  >
                    <span className="truncate" title={from}>{from}</span>
                    <ArrowRight
                      size={12}
                      className="shrink-0"
                      aria-label={t.destination}
                      role="img"
                    />
                    <span className="truncate" title={to}>{to}</span>
                  </p>
                  {state.path && !going && (
                    <p className="mt-0.5 text-2xl font-semibold tracking-tight">
                      {t.aboutMinutes(totalMinutes)}
                    </p>
                  )}
                  {state.path && timing && !going && (
                    <p className="text-[11px] leading-snug text-neutral-600 dark:text-neutral-400">
                      {timing.waitMinutes != null ? t.expectedWait(timing.waitMinutes) : t.waitUnknown}
                    </p>
                  )}
                  {state.path && !going && <p className="text-sm text-neutral-700 dark:text-neutral-300">{t.arriveBy(arriveAt)}</p>}
                </div>
                {state && !going && (
                  <button
                    onClick={async () => {
                      // Keep what the link is for: the language, and the place
                      // a route actually ends at. Sending only two station
                      // codes dropped the final walk and reopened in English.
                      const params = new URLSearchParams({
                        from: state.start.code,
                        to: state.destination.code,
                        lang,
                      });
                      if (state.finalWalk) {
                        params.set("toName", state.finalWalk.name);
                        params.set("toLat", String(state.finalWalk.to.lat));
                        params.set("toLon", String(state.finalWalk.to.lon));
                      }
                      const url = `${window.location.origin}${window.location.pathname}?${params.toString()}`;
                      const title = `${stationName(state.start, lang)} → ${stationName(state.destination, lang)}`;
                      const text = `${title} · ${t.aboutMinutes(totalMinutes)}${fareText(t, computeFare(state.path, fares)) ? ` · ${fareText(t, computeFare(state.path, fares))}` : ""}`;
                      try {
                        if (navigator.share) await navigator.share({ title, text, url });
                        else await navigator.clipboard.writeText(url);
                        setShareState("shared");
                      } catch {
                        // Cancelling the share sheet is not a failure; only
                        // report a real copy failure.
                        setShareState("failed");
                      }
                      window.setTimeout(() => setShareState("idle"), 2500);
                    }}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                    aria-label={t.shareRoute}
                    title={t.shareRoute}
                  >
                    <Share2 size={18} aria-hidden="true" />
                  </button>
                )}
                <span className="sr-only" role="status">
                  {shareState === "shared" ? t.routeShared : shareState === "failed" ? t.shareFailed : ""}
                </span>
                <button
                  onClick={onClose}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
                  aria-label={t.close}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Scrolls away: pinned, these would take most of a small phone's sheet. */}
            {state.path && !going && (
              <div className="shrink-0 px-4 pt-1">
              {timing?.warnings.map((w) => (
                <p
                  key={`${w.line}-${w.station.code}`}
                  role="status"
                  className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs leading-snug text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                >
                  {w.kind === "lastTrain"
                    ? t.warnLast(lineName(w.line, lang), clockLabel(w.last, lang))
                    : t.warnClosed(lineName(w.line, lang), clockLabel(w.first, lang))}
                </p>
              ))}
              {board && firstRide && (
                <div className="boarding-card" style={{borderLeftColor: LINE_COLORS[firstRide.line]}}>
                  <p className="text-sm font-medium">{firstWalk ? t.walk(distanceLabel(firstWalk.meters, lang)) : lang === "th" ? "ขึ้นรถที่" : "Board at"}</p>
                  <h3 className="text-xl font-bold">{stationName(board, lang)} · {shownCode(board)}</h3>
                  <p lang={alt} className="text-sm opacity-75">{stationName(board, alt)}</p>
                  <p className="mt-1 text-sm">{lineName(firstRide.line, lang)}</p>
                  {firstRide.toward && <p className="font-semibold">
                    {firstRide.via ? t.boardTowardVia(stationName(firstRide.toward, lang), stationName(firstRide.via, lang)) : t.boardToward(stationName(firstRide.toward, lang))}
                    <span lang={alt} className="block text-sm font-normal opacity-75">{stationName(firstRide.toward, alt)}</span>
                  </p>}
                  {firstRide.stations[1] && <p className="mt-1 text-sm">{lang === "th" ? "สถานีถัดไป" : "Next stop"} · {stationName(firstRide.stations[1], lang)}</p>}
                  {alight && <p className="text-sm font-semibold">
                    {rides.length > 1 ? (lang === "th" ? "เปลี่ยนสายที่" : "Change at") : (lang === "th" ? "ลงที่" : "Get off at")} {stationName(alight, lang)} · {t.stops(firstRide.stations.length - 1)}
                  </p>}
                </div>
              )}
              <button type="button" aria-label={t.startGo} onClick={() => { setGoing(true); sheetRef.current?.querySelector(".overflow-y-auto")?.scrollTo(0,0); }}
                className="my-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 font-semibold text-white">
                {lang === "th" ? "เริ่มนำทาง" : "Start guidance"} <ArrowRight size={18} aria-hidden />
              </button>
                <RouteSummary path={state.path} changes={changes} finalWalk={finalWalk} firstWalk={firstWalk} />
              </div>
            )}

            {going && state.path && steps.length > 0 ? (
              <>
                <GoView steps={steps} position={userPosition}
                  from={state.start.code} to={state.destination.code} onRide={setActiveRide}
                  initial={Math.max(0, steps.findIndex(step => stepId(step) === saved))}
                  onEnd={() => { endTrip(); setSaved(null); setGoing(false); }} />
                <div className="px-4 pb-4"><StopAlertControl alert={stopAlert}/></div>
              </>
            ) : (
              <>
            {state.path && options.length > 1 && (
              <div role="group" aria-label={t.routeChoices} className="flex shrink-0 gap-2 overflow-x-auto px-4 pt-2 pb-1">
                {options.map((option, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-pressed={i === selected}
                    onClick={() => onSelectOption?.(i)}
                    className={`flex min-h-14 shrink-0 flex-col items-start justify-center rounded-xl border-2 px-3 py-1 text-left ${
                      i === selected
                        ? "border-blue-700 bg-blue-50 dark:bg-blue-950"
                        : "border-neutral-200 dark:border-neutral-700"
                    }`}
                  >
                    <span className="text-xs font-semibold">
                      {option.labels.map((l) => t[LABEL_KEY[l]]).join(" · ") || t.routeChoices}
                    </span>
                    <span className="text-xs text-neutral-700 dark:text-neutral-300">
                      {[
                        t.aboutMinutes(totalMinutes + option.minutes - (options[selected]?.minutes ?? option.minutes)),
                        option.fare !== null && settings.showFare ? t.fareTotal(option.fare) : "",
                        t.changes(effectiveChanges(option.path)),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {!state.path && state.blockedBy && state.blockedBy.length > 0 ? (
              <div className="flex flex-col items-center gap-3 px-4 py-6 text-center">
                <p className="text-sm text-neutral-700 dark:text-neutral-300">
                  {t.noRouteLinesOff(state.blockedBy.map((l) => lineName(l, lang)).join(", "))}
                </p>
                {onUseLines && (
                  <button
                    type="button"
                    onClick={() => onUseLines(state.blockedBy!)}
                    className="min-h-11 rounded-md bg-neutral-800 px-5 text-sm font-semibold text-white hover:bg-neutral-700"
                  >
                    {t.useLinesForRoutes(state.blockedBy.map((l) => lineName(l, lang)).join(", "))}
                  </button>
                )}
              </div>
            ) : (
              !state.path && (
                <p className="px-4 py-6 text-center text-sm text-neutral-600 dark:text-neutral-400">
                  {t.noRoute}
                </p>
              )
            )}

            {state.path && firstWalk && (
              <div className="flex items-stretch gap-3 px-4 pt-2">
                <div className="relative w-4 shrink-0">
                  <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dotted border-neutral-400" />
                  <span className="absolute top-1/2 left-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white dark:bg-neutral-900">
                    <MapPin size={12} className="text-blue-700 dark:text-blue-400" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex-1 py-1.5">
                  <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{t.walkTo(stationName(state.start, lang))}</p>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {t.walkFor(distanceLabel(firstWalk.meters, lang), firstWalk.minutes)}
                  </p>
                  {firstWalk.meters > LONG_WALK_METERS && (
                    <p className="text-xs font-medium text-amber-800 dark:text-amber-300">{t.longWalk}</p>
                  )}
                </div>
              </div>
            )}

            {state.path && (
              <ul id={listId} className="flex flex-col px-4 pt-1">
                {legs.map((leg, i) => {
                  const isLast = i === lastIndex;
                  const nextLeg = legs[i + 1];
                  // Connector colors: the line ridden into this station, and out of it.
                  // A walking transfer has no line, so it's drawn dashed and grey.
                  const incomingColor = leg.mode === "ride" && leg.line ? LINE_COLORS[leg.line] : null;
                  const outgoingColor = nextLeg?.mode === "ride" && nextLeg.line ? LINE_COLORS[nextLeg.line] : null;
                  // The line ridden before this boarding point, even across a walk.
                  const lineBefore = legs.slice(0, i + 1).findLast((l) => l.line)?.line;
                  const dotColor = incomingColor ?? outgoingColor ?? LINE_COLORS[leg.station.lines[0].line];
                  // For a change badge: the next line actually ridden, past any walk.
                  const nextRide = legs.slice(i + 1).find((l) => l.mode === "ride");
                  const nextLineColor = nextRide?.line ? LINE_COLORS[nextRide.line] : null;

                  // A hidden run is drawn once, at its first station, as one tappable row.
                  if (hidden[i]) {
                    if (hidden[i - 1]) return null;
                    let count = 0;
                    while (i + count < legs.length && hidden[i + count]) count += 1;
                    return (
                      <li key={`collapsed-${i}`} className="flex items-stretch gap-3">
                        <div className="relative w-4 shrink-0">
                          <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dotted border-neutral-300 dark:border-neutral-600" />
                        </div>
                        <div className="flex-1 py-1">
                          <button
                            type="button"
                            onClick={() => {
                              showAllStops = true;
                              setExpanded(true);
                            }}
                            aria-controls={listId}
                            aria-expanded={false}
                            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-neutral-300 px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                          >
                            <ChevronDown size={14} aria-hidden="true" />
                            {t.showStops(count)}
                          </button>
                        </div>
                      </li>
                    );
                  }

                  const isDestination = isLast;
                  return (
                    <li
                      key={`${leg.station.code}-${i}`}
                      className="bt-rise flex items-stretch gap-3"
                      style={{ "--i": Math.min(i, 12) } as React.CSSProperties}
                    >
                      <div className="relative w-4 shrink-0">
                        {i > 0 &&
                          (leg.mode === "walk" ? (
                            <span className="absolute top-0 left-1/2 h-1/2 -translate-x-1/2 border-l-2 border-dotted border-neutral-400" />
                          ) : (
                            incomingColor && (
                              <span
                                className="absolute top-0 left-1/2 h-1/2 w-0.5 -translate-x-1/2"
                                style={{ backgroundColor: incomingColor }}
                              />
                            )
                          ))}
                        {!isLast &&
                          (nextLeg.mode === "walk" ? (
                            <span className="absolute bottom-0 left-1/2 h-1/2 -translate-x-1/2 border-l-2 border-dotted border-neutral-400" />
                          ) : (
                            outgoingColor && (
                              <span
                                className="absolute bottom-0 left-1/2 h-1/2 w-0.5 -translate-x-1/2"
                                style={{ backgroundColor: outgoingColor }}
                              />
                            )
                          ))}
                        <span
                          className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-neutral-900 ${
                            isDestination ? "h-3.5 w-3.5" : "h-2.5 w-2.5"
                          }`}
                          style={{ backgroundColor: dotColor }}
                        />
                      </div>
                      <div className={`flex-1 py-1.5 ${isDestination ? "pb-3" : ""}`}>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium">
                          <button
                            type="button"
                            onClick={() => { setMap(true); onFocusStation?.(leg.station); }}
                            className={`-my-3 min-h-11 min-w-11 rounded text-left hover:underline hover:underline-offset-2 ${isDestination ? "font-semibold" : ""}`}
                          >
                            {stationName(leg.station, lang)}
                          </button>
                          <span className="rounded bg-neutral-100 px-1 py-px font-mono text-[10px] font-semibold tracking-wide text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                            {shownCode(leg.station)}
                          </span>
                          {i === 0 && (
                            <span className="rounded-md bg-neutral-800 px-1.5 py-px text-[10px] font-semibold text-white">
                              {t.boardHere}
                            </span>
                          )}
                          {isDestination && (
                            <span className="rounded-md bg-neutral-800 px-1.5 py-px text-[10px] font-semibold text-white">
                              {t.getOffHere}
                            </span>
                          )}
                          {leg.isChange && (
                            <span className="inline-flex items-center gap-1" title={t.changeLine}>
                              <span className="sr-only">
                                {nextRide?.line ? t.changeLineTo(lineName(nextRide.line, lang)) : t.changeLine}
                              </span>
                              <span
                                className="h-2.5 w-2.5 rounded-full ring-1 ring-white dark:ring-neutral-900"
                                style={{ backgroundColor: incomingColor ?? "#999" }}
                              />
                              <ArrowRight size={10} className="text-neutral-600 dark:text-neutral-400" aria-hidden="true" />
                              <span
                                className="h-2.5 w-2.5 rounded-full ring-1 ring-white dark:ring-neutral-900"
                                style={{ backgroundColor: nextLineColor ?? "#999" }}
                              />
                            </span>
                          )}
                        </p>
                        {leg.mode === "walk" && leg.walkMeters !== undefined && (
                          <p className="text-xs text-neutral-600 dark:text-neutral-400">{t.walked(distanceLabel(leg.walkMeters, lang))}</p>
                        )}
                        {leg.boardToward && nextLeg?.line && lineBefore && newFare(lineBefore, nextLeg.line) && (
                          <p className="text-xs font-medium text-amber-800 dark:text-amber-300">{t.newTicket}</p>
                        )}
                        {(() => {
                          const ride = leg.boardToward && rides.find((r) => r.stations[0].code === leg.station.code);
                          return ride ? (
                            <p className="text-sm font-medium">
                              {t.rideStops(ride.stations.length - 1, stationName(ride.stations[ride.stations.length - 1], lang))}
                            </p>
                          ) : null;
                        })()}
                        {leg.boardToward && (
                          <p className="text-xs text-neutral-600 dark:text-neutral-300">
                            {nextLeg?.line && (
                              // The line by name, so it never depends on colour alone.
                              <span lang={lang} className="font-medium">{lineName(nextLeg.line, lang)} · </span>
                            )}
                            {leg.boardVia
                              ? t.boardTowardVia(stationName(leg.boardToward, lang), stationName(leg.boardVia, lang))
                              : t.boardToward(stationName(leg.boardToward, lang))}
                          </p>
                        )}
                        {leg.boardToward && leg.station.hasLiveArrivals && nextLeg?.line && (
                          // Live times for the platform this route boards from.
                          <LiveEta
                            station={leg.station}
                            directionKey={leg.boardToward.code}
                          />
                        )}
                        {leg.boardToward && !leg.station.hasLiveArrivals && nextLeg?.line && (
                          // No live feed on this line: give the published
                          // frequency instead of leaving the boarding point blank.
                          <ScheduledFrequency line={nextLeg.line} />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {state.path && finalWalk && (
              <div className="flex items-stretch gap-3 px-4">
                <div className="relative w-4 shrink-0">
                  <span className="absolute inset-y-0 left-1/2 -translate-x-1/2 border-l-2 border-dotted border-teal-700/60 dark:border-teal-300/60" />
                  <span className="absolute top-1/2 left-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white dark:bg-neutral-900">
                    <MapPin size={12} className="text-teal-700 dark:text-teal-300" aria-hidden="true" />
                  </span>
                </div>
                <div className="flex-1 py-1.5">
                  <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{finalWalk.name}</p>
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    {t.walkFor(distanceLabel(finalWalk.meters, lang), finalWalk.minutes)}
                  </p>
                  {finalWalk.meters > LONG_WALK_METERS && (
                    <p className="text-xs font-medium text-amber-800 dark:text-amber-300">{t.longWalk}</p>
                  )}
                  <a
                    href={directionsUrl(finalWalk.from, finalWalk.to, "walking")}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-teal-700 underline underline-offset-2 hover:text-teal-900 dark:text-teal-300 dark:hover:text-teal-100"
                  >
                    <Footprints size={12} aria-hidden="true" />
                    {t.walkingDirections}
                  </a>
                </div>
              </div>
            )}

            {state.path && collapsible && expanded && (
              <div className="px-4 pb-1">
                <button
                  type="button"
                  onClick={() => {
                    showAllStops = false;
                    setExpanded(false);
                  }}
                  aria-controls={listId}
                  aria-expanded
                  className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-neutral-700 underline underline-offset-2 hover:text-neutral-900 dark:text-neutral-300 dark:hover:text-white"
                >
                  <ChevronUp size={14} aria-hidden="true" />
                  {t.hideStops}
                </button>
              </div>
            )}

            <div className="mt-1 border-t border-neutral-200 px-4 py-2.5 dark:border-neutral-800">
              {state.path && <StopAlertControl alert={stopAlert} />}
              <GoogleMapsLink href={directionsUrl(userPosition ?? state.start, state.destination)} />
            </div>
            {state.path && (
              <div className="border-t border-neutral-200 px-4 py-2 dark:border-neutral-800">
                <ReportIssue
                  trigger="link"
                  initialCategory="route"
                  context={{
                    lang,
                    startCode: state.start.code,
                    destinationCode: state.destination.code,
                    routeMinutes: totalMinutes,
                    routeChanges: changes,
                  }}
                  label={t.reportContextual}
                />
              </div>
            )}
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

const LABEL_KEY = {
  fastest: "labelFastest",
  cheapest: "labelCheapest",
  fewestChanges: "labelFewestChanges",
  leastWalking: "labelLeastWalking",
} as const;

/** "22:45", in Bangkok whatever zone the phone is set to. */
function clockAt(ms: number, lang: "en" | "th"): string {
  return new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  }).format(ms);
}

function RouteSummary({
  path,
  changes,
  finalWalk,
  firstWalk,
}: {
  path: PathResult;
  changes: number;
  finalWalk?: FinalWalk | null;
  firstWalk?: FinalWalk | null;
}) {
  const { lang, t } = useT();
  const parts = [t.stops(path.stops), t.changes(changes)];
  const walkMeters = path.walkMeters + (finalWalk?.meters ?? 0) + (firstWalk?.meters ?? 0);
  if (walkMeters > 0) parts.push(t.walk(distanceLabel(walkMeters, lang)));
  const showFare = useSettingsStore((s) => s.settings.showFare);
  const fares = useFares(showFare);
  const fare = showFare ? computeFare(path, fares) : null;
  return (
    <>
      <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">{parts.join(" · ")}</p>
      {fare && (
        <div data-testid="route-fare" className="mt-1 text-sm text-neutral-900 dark:text-neutral-100">
          <p className="font-semibold">{fareText(t, fare)}</p>
          {fare.segments.length > 1 && (
            <p className="text-xs text-neutral-600 dark:text-neutral-300">
              {fare.segments.map((s) => t.fareLeg(lang === "th" ? s.nameTh : s.name, s.fare)).join(" · ")}
            </p>
          )}
          {fare.applied.map((rule) => (
            <p key={rule.id} className="text-xs text-neutral-600 dark:text-neutral-300">
              {lang === "th" ? rule.message.th : rule.message.en}
            </p>
          ))}
          <p className="text-xs text-neutral-600 dark:text-neutral-300">{t.faresAsOf(fare.asOf)}</p>
        </div>
      )}
    </>
  );
}

function ScheduledFrequency({ line }: { line: LineKey }) {
  const { t } = useT();
  const headway = headwayMinutes(line);
  if (!headway) return null;
  return (
    <p className="text-xs text-neutral-600 dark:text-neutral-400">
      {t.everyMinutes(headway)}
    </p>
  );
}

function LiveEta({ station, directionKey }: { station: Station; directionKey?: string }) {
  const { data, now } = useArrivals(station.code);
  const schedule = scheduleNow(useStationSchedule(station.code), now);
  const { lang, t } = useT();
  const { showLiveTimes, upcomingCount } = useSettingsStore((s) => s.settings);
  if (!showLiveTimes) return null;
  const fallback = schedule && (
    <p className="text-xs text-neutral-600 dark:text-neutral-300">
      {schedule.kind === "service" ? t.scheduledEvery(headwayLabel(schedule.every)) : t.scheduledHours(schedule.first, schedule.last)}
    </p>
  );
  if (!data) return fallback;
  const age = <span> · BTS · {updatedAgoLabel(data.timestamp, now, t)}</span>;
  if (!data.service_active) {
    // Upstream's next_service string already includes its own leading "~"
    // (e.g. "~05:30") - strip it before adding ours, or it doubles up.
    const nextService = data.next_service?.replace(/^~\s*/, "") ?? "?";
    return (
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        {t.notRunning(nextService)}
        {age}
      </p>
    );
  }
  // Never suggest a departure from the opposite platform.
  const platform = data.platforms?.find(p => directionKey && p.direction_key === directionKey);
  const trains = upcomingTrains(platform?.trains ?? [], data.timestamp, now);
  const [next, ...upcoming] = trains;
  if (!next || next.left === null) return fallback;
  const clockTime = arrivalClockTime(data.timestamp, trainEtaMinutes(next.train), lang);
  const laterMinutes = upcoming
    .slice(0, Math.max(0, upcomingCount - 1))
    .map(({ left }) => minutesLabel(left, t))
    .join(", ");
  return (
    <p className="text-xs text-neutral-600 dark:text-neutral-300">
      {t.nextArrival} {next.left !== null && next.left <= 0 ? "" : "~"}{minutesLabel(next.left, t)}
      {clockTime ? ` · ${clockTime}` : ""}
      {laterMinutes ? ` (${t.then} ~${laterMinutes})` : ""}
      {age}
    </p>
  );
}
