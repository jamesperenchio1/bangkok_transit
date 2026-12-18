"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { ArrowLeft, Bookmark, Compass, House, Settings, WifiOff } from "lucide-react";
import { stationsByCode } from "@/data/stations";
import { restoreLang, useLangStore, useT } from "@/lib/i18n";
import { restoreSettings, useSettingsStore } from "@/lib/settings-store";
import { useNow } from "@/lib/use-now";
import type { ActiveViewModel } from "./ActiveJourneyView";
import { Dialog } from "./Dialog";
import { HomeView, type HomeActiveSummary } from "./HomeView";

// Home is the first paint. Everything reachable from it loads on demand so
// opening /v2 does not ship the planner, journey, map, saved and settings
// screens before the rider has asked for any of them.
function ViewLoading() {
  return <div className="v2-view" aria-busy="true" />;
}

const ActiveJourneyView = dynamic(() => import("./ActiveJourneyView").then((m) => m.ActiveJourneyView), {
  loading: ViewLoading,
});
const ExploreView = dynamic(() => import("./ExploreView").then((m) => m.ExploreView), {
  loading: ViewLoading,
});
const PlanView = dynamic(() => import("./PlanView").then((m) => m.PlanView), {
  loading: ViewLoading,
});
const RouteDetailView = dynamic(() => import("./RouteDetailView").then((m) => m.RouteDetailView), {
  loading: ViewLoading,
});
const SavedView = dynamic(() => import("./SavedView").then((m) => m.SavedView), {
  loading: ViewLoading,
});
const SettingsView = dynamic(() => import("./SettingsView").then((m) => m.SettingsView), {
  loading: ViewLoading,
});
const HelpView = dynamic(() => import("./HelpView").then((m) => m.HelpView), {
  loading: ViewLoading,
});
import { buildTripPlans, journeyProgress, resolveActiveOption, type TripPlanResult } from "./journey";
import { stringsFor } from "./strings";
import {
  clearActiveJourney,
  clearAllV2Data,
  loadActiveJourney,
  loadFavorites,
  loadRecents,
  resolveEndpointRef,
  saveActiveJourney,
  saveFavorites,
  saveRecents,
} from "./storage";
import type {
  Endpoint,
  Favorite,
  RecentJourney,
  ResolvedFavorite,
  ResolvedRecent,
  StoredActiveJourney,
} from "./types";
import { endpointKey, endpointName, refKey, toEndpointRef } from "./types";

type Tab = "home" | "explore" | "saved";

type Screen =
  | { name: "tab"; tab: Tab }
  | { name: "settings" }
  | { name: "help" }
  | { name: "plan"; from: Endpoint; to: Endpoint; now: number }
  | { name: "detail"; from: Endpoint; to: Endpoint; now: number; altId: string }
  | { name: "active" };

/**
 * URLs with `?from=&to=` are a shared route, not the device's in-progress
 * journey. An active journey is device-local and must resume on Home after a
 * reload, so its entry (and a return to the tab root) drop those query params.
 */
function urlWithoutRouteQuery(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("from");
  url.searchParams.delete("to");
  return `${url.pathname}${url.search}${url.hash}`;
}

function subscribeOnline(callback: () => void): () => void {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function useOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => (typeof navigator !== "undefined" ? !navigator.onLine : false),
    () => false,
  );
}

function BrandMark() {
  return (
    <svg className="v2-brandmark" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="26" height="26" rx="6" fill="var(--v2-ink)" />
      <path
        d="M7 20 C10 13 15 15 21 7"
        stroke="var(--v2-accent)"
        strokeWidth="2.6"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="7" cy="20" r="2.3" fill="var(--v2-paper)" />
      <circle cx="21" cy="7" r="2.3" fill="var(--v2-paper)" />
    </svg>
  );
}

export function V2App() {
  const { lang, t } = useT();
  const s = stringsFor(lang);
  const setLang = useLangStore((state) => state.setLang);
  const restored = useSettingsStore((state) => state.restored);
  const theme = useSettingsStore((state) => state.settings.theme);
  const reduceMotion = useSettingsStore((state) => state.settings.reduceMotion);

  const [screen, setScreenState] = useState<Screen>({ name: "tab", tab: "home" });
  const [lastTab, setLastTab] = useState<Tab>("home");
  const [from, setFrom] = useState<Endpoint | null>(null);
  const [to, setTo] = useState<Endpoint | null>(null);
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [recents, setRecents] = useState<RecentJourney[]>([]);
  const [active, setActive] = useState<StoredActiveJourney | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [cancelActiveDialog, setCancelActiveDialog] = useState(false);
  const [clearDataDialog, setClearDataDialog] = useState(false);
  const [pendingStart, setPendingStart] = useState<{ from: Endpoint; to: Endpoint; altId: string } | null>(
    null,
  );

  const toastTimer = useRef<number | null>(null);
  // Each pushed screen carries its state in the history entry. Back then
  // restores the exact planner step (detail -> comparison -> home) instead of
  // asking the browser to leave the PWA, and cannot replay stale step state.
  const screenRef = useRef<Screen>(screen);
  const depthRef = useRef(0);
  const pendingTabRef = useRef<Tab | null>(null);
  const deepLinkReadRef = useRef(false);
  const offline = useOffline();
  const activeNow = useNow(15_000);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.history.replaceState(
      { ...window.history.state, __v2Screen: screenRef.current, __v2Depth: 0 },
      "",
    );
    const onPop = (event: PopStateEvent) => {
      if (pendingTabRef.current) {
        const tab = pendingTabRef.current;
        pendingTabRef.current = null;
        const next: Screen = { name: "tab", tab };
        depthRef.current = 0;
        screenRef.current = next;
        window.history.replaceState(
          { ...window.history.state, __v2Screen: next, __v2Depth: 0 },
          "",
          urlWithoutRouteQuery(),
        );
        setScreenState(next);
        return;
      }
      const state = event.state as { __v2Screen?: Screen; __v2Depth?: number } | null;
      const next = state?.__v2Screen ?? { name: "tab", tab: "home" };
      depthRef.current = typeof state?.__v2Depth === "number" ? state.__v2Depth : 0;
      screenRef.current = next;
      setScreenState(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Restore language, theme and saved local state after hydration only: the
  // static export is prerendered without storage access.
  useEffect(() => {
    restoreLang();
    restoreSettings();
    /* eslint-disable react-hooks/set-state-in-effect */
    setFavorites(loadFavorites());
    setRecents(loadRecents());
    setActive(loadActiveJourney());
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // The theme setting drives <html data-theme>, which the route-scoped CSS
  // reads together with prefers-color-scheme.
  useEffect(() => {
    if (!restored) return;
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
  }, [restored, theme]);

  useEffect(() => {
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const activeModel = useMemo<ActiveViewModel>(() => {
    if (!active) return { status: "error" };
    const fromEndpoint = resolveEndpointRef(active.from);
    const toEndpoint = resolveEndpointRef(active.to);
    if (!fromEndpoint || !toEndpoint) return { status: "error" };
    const resolved = resolveActiveOption(fromEndpoint, toEndpoint, active.alternativeId, active.startedAt);
    if (!resolved) return { status: "error" };
    return { status: "ok", from: fromEndpoint, to: toEndpoint, option: resolved.option };
  }, [active]);

  const activeSummary = useMemo<HomeActiveSummary | null>(() => {
    if (!active) return null;
    if (activeModel.status === "ok") {
      const plan = activeModel.option.journey;
      const progress = journeyProgress(plan, active.startedAt, active.manualStep, activeNow);
      const stepIndex = Math.min(progress.stepIndex, plan.steps.length - 1);
      return {
        stepIndex,
        totalSteps: plan.steps.length,
        fromName: endpointName(activeModel.from, lang),
        toName: endpointName(activeModel.to, lang),
      };
    }
    const fromEndpoint = resolveEndpointRef(active.from);
    const toEndpoint = resolveEndpointRef(active.to);
    return {
      stepIndex: 0,
      totalSteps: 1,
      fromName: fromEndpoint ? endpointName(fromEndpoint, lang) : "—",
      toName: toEndpoint ? endpointName(toEndpoint, lang) : "—",
    };
  }, [active, activeModel, activeNow, lang]);

  const resolvedFavorites = useMemo<ResolvedFavorite[]>(() => {
    const out: ResolvedFavorite[] = [];
    for (const favorite of favorites) {
      const endpoint = resolveEndpointRef(favorite.endpoint);
      if (endpoint) out.push({ id: favorite.id, endpoint, addedAt: favorite.addedAt });
    }
    return out;
  }, [favorites]);

  const resolvedRecents = useMemo<ResolvedRecent[]>(() => {
    const out: ResolvedRecent[] = [];
    for (const recent of recents) {
      const fromEndpoint = resolveEndpointRef(recent.from);
      const toEndpoint = resolveEndpointRef(recent.to);
      if (fromEndpoint && toEndpoint) {
        out.push({ id: recent.id, from: fromEndpoint, to: toEndpoint, at: recent.at });
      }
    }
    return out;
  }, [recents]);

  const planResult = useMemo<TripPlanResult | null>(() => {
    if (screen.name === "plan" || screen.name === "detail") {
      return buildTripPlans(screen.from, screen.to, screen.now);
    }
    return null;
  }, [screen]);

  const detailOption =
    screen.name === "detail" && planResult?.status === "ok"
      ? (planResult.options.find((option) => option.id === screen.altId) ?? planResult.options[0])
      : null;

  const isFavorite = useCallback(
    (endpoint: Endpoint) => favorites.some((favorite) => refKey(favorite.endpoint) === endpointKey(endpoint)),
    [favorites],
  );

  const toggleFavorite = useCallback(
    (endpoint: Endpoint) => {
      const key = endpointKey(endpoint);
      const existing = favorites.find((favorite) => refKey(favorite.endpoint) === key);
      let next: Favorite[];
      if (existing) {
        next = favorites.filter((favorite) => favorite.id !== existing.id);
        notify(s.favoriteRemoved);
      } else {
        const favorite: Favorite = {
          id: `${key}-${Date.now().toString(36)}`,
          endpoint: toEndpointRef(endpoint),
          addedAt: Date.now(),
        };
        next = [favorite, ...favorites].slice(0, 30);
        notify(s.favoriteSaved);
      }
      setFavorites(next);
      saveFavorites(next);
    },
    [favorites, notify, s.favoriteRemoved, s.favoriteSaved],
  );

  const rememberJourney = useCallback(
    (fromEndpoint: Endpoint, toEndpoint: Endpoint) => {
      const id = `${endpointKey(fromEndpoint)}>${endpointKey(toEndpoint)}`;
      const entry: RecentJourney = {
        id,
        from: toEndpointRef(fromEndpoint),
        to: toEndpointRef(toEndpoint),
        at: Date.now(),
      };
      const next = [
        entry,
        ...recents.filter((recent) => `${refKey(recent.from)}>${refKey(recent.to)}` !== id),
      ].slice(0, 10);
      setRecents(next);
      saveRecents(next);
    },
    [recents],
  );

  const navigate = useCallback((next: Screen) => {
    // Keep the current entry as the place we came from, then push the next
    // screen as its own entry so the browser/Android back gesture can restore it.
    window.history.replaceState(
      { ...window.history.state, __v2Screen: screenRef.current, __v2Depth: depthRef.current },
      "",
    );
    depthRef.current += 1;
    window.history.pushState(
      { ...window.history.state, __v2Screen: next, __v2Depth: depthRef.current },
      "",
    );
    screenRef.current = next;
    setScreenState(next);
  }, []);

  const showRoot = useCallback((next: Screen) => {
    // Deliberately changing tab or finishing a journey returns to the root
    // entry, not a fresh stack on top of the old one.
    const step = depthRef.current;
    if (step > 0 && typeof window !== "undefined") {
      pendingTabRef.current = next.name === "tab" ? next.tab : "home";
      window.history.go(-step);
      depthRef.current = 0;
      screenRef.current = next;
      setScreenState(next);
      return;
    }
    if (typeof window !== "undefined") {
      window.history.replaceState(
        { ...window.history.state, __v2Screen: next, __v2Depth: 0 },
        "",
      );
    }
    depthRef.current = 0;
    screenRef.current = next;
    setScreenState(next);
  }, []);

  const goTab = useCallback(
    (tab: Tab) => {
      setLastTab(tab);
      showRoot({ name: "tab", tab });
    },
    [showRoot],
  );

  const openPlan = useCallback(
    (fromEndpoint: Endpoint, toEndpoint: Endpoint) => {
      // Share links are station-to-station URLs: `?from=CEN&to=E4`. Places
      // stay device-local because a saved Google-style UUID would not resolve
      // in another browser's bundled index.
      if (fromEndpoint.kind === "station" && toEndpoint.kind === "station" && typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("from", fromEndpoint.station.code);
        url.searchParams.set("to", toEndpoint.station.code);
        window.history.replaceState(
          {
            ...window.history.state,
            __v2Screen: screenRef.current,
            __v2Depth: depthRef.current,
          },
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
      rememberJourney(fromEndpoint, toEndpoint);
      navigate({ name: "plan", from: fromEndpoint, to: toEndpoint, now: Date.now() });
    },
    [navigate, rememberJourney],
  );

  // A shared station pair opens straight into the comparison screen once,
  // rather than making the visitor retype the two codes. Unknown or identical
  // codes are ignored exactly like the classic app ignores bad query values.
  useEffect(() => {
    if (deepLinkReadRef.current || typeof window === "undefined") return;
    deepLinkReadRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const fromCode = params.get("from");
    const toCode = params.get("to");
    if (!fromCode || !toCode || fromCode === toCode) return;
    const fromStation = stationsByCode.get(fromCode);
    const toStation = stationsByCode.get(toCode);
    if (!fromStation || !toStation) return;
    const fromEndpoint: Endpoint = { kind: "station", station: fromStation };
    const toEndpoint: Endpoint = { kind: "station", station: toStation };
    /* eslint-disable react-hooks/set-state-in-effect */
    setFrom(fromEndpoint);
    setTo(toEndpoint);
    /* eslint-enable react-hooks/set-state-in-effect */
    openPlan(fromEndpoint, toEndpoint);
  }, [openPlan]);

  const openRecent = useCallback(
    (fromEndpoint: Endpoint, toEndpoint: Endpoint) => {
      setFrom(fromEndpoint);
      setTo(toEndpoint);
      openPlan(fromEndpoint, toEndpoint);
    },
    [openPlan],
  );

  const doStart = useCallback(
    (fromEndpoint: Endpoint, toEndpoint: Endpoint, alternativeId: string) => {
      const record: StoredActiveJourney = {
        id: `j-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        from: toEndpointRef(fromEndpoint),
        to: toEndpointRef(toEndpoint),
        alternativeId,
        startedAt: Date.now(),
        manualStep: 0,
      };
      setActive(record);
      saveActiveJourney(record);
      rememberJourney(fromEndpoint, toEndpoint);
      setPendingStart(null);
      // Starting a journey turns a shared route link into this device's
      // in-progress journey; keep the URL as a share link no longer.
      window.history.replaceState(
        {
          ...window.history.state,
          __v2Screen: screenRef.current,
          __v2Depth: depthRef.current,
        },
        "",
        urlWithoutRouteQuery(),
      );
      navigate({ name: "active" });
      notify(s.journeyStarted);
    },
    [navigate, notify, rememberJourney, s.journeyStarted],
  );

  const requestStart = useCallback(
    (fromEndpoint: Endpoint, toEndpoint: Endpoint, alternativeId: string) => {
      if (active) {
        setPendingStart({ from: fromEndpoint, to: toEndpoint, altId: alternativeId });
        return;
      }
      doStart(fromEndpoint, toEndpoint, alternativeId);
    },
    [active, doStart],
  );

  const handleManualStep = useCallback(
    (index: number) => {
      if (!active) return;
      const next = { ...active, manualStep: index };
      setActive(next);
      saveActiveJourney(next);
    },
    [active],
  );

  const handleComplete = useCallback(() => {
    if (active && activeModel.status === "ok") {
      rememberJourney(activeModel.from, activeModel.to);
    }
    clearActiveJourney();
    setActive(null);
    setCancelActiveDialog(false);
    goTab("home");
    notify(s.journeyCompleted);
  }, [active, activeModel, goTab, notify, rememberJourney, s.journeyCompleted]);

  const confirmCancelActive = useCallback(() => {
    clearActiveJourney();
    setActive(null);
    setCancelActiveDialog(false);
    goTab("home");
    notify(s.journeyCancelled);
  }, [goTab, notify, s.journeyCancelled]);

  const confirmClearData = useCallback(() => {
    clearAllV2Data();
    setFavorites([]);
    setRecents([]);
    setActive(null);
    setFrom(null);
    setTo(null);
    setPendingStart(null);
    setClearDataDialog(false);
    notify(s.clearDataDone);
  }, [notify, s.clearDataDone]);

  const removeFavorite = useCallback(
    (id: string) => {
      const next = favorites.filter((favorite) => favorite.id !== id);
      setFavorites(next);
      saveFavorites(next);
      notify(s.favoriteRemoved);
    },
    [favorites, notify, s.favoriteRemoved],
  );

  const removeRecent = useCallback((id: string) => {
    setRecents((previous) => {
      const next = previous.filter((recent) => recent.id !== id);
      saveRecents(next);
      return next;
    });
  }, []);

  const goBack = () => {
    if (depthRef.current > 0) {
      window.history.back();
      return;
    }
    if (screen.name !== "tab") showRoot({ name: "tab", tab: lastTab });
  };

  const showTabbar = screen.name === "tab";
  const currentTab = screen.name === "tab" ? screen.tab : null;
  const screenTitle =
    screen.name === "settings"
      ? t.settingsTitle
      : screen.name === "help"
        ? s.helpTitle
        : screen.name === "plan"
          ? s.planTitle
          : screen.name === "detail"
            ? s.routeDetailTitle
            : screen.name === "active"
              ? s.activeTitle
              : t.appTitle;

  return (
    <div className={`v2-root ${reduceMotion ? "v2-reduce-motion" : ""}`.trim()}>
      <div className="v2-frame">
        <header className="v2-topbar">
          <div className="v2-topbar-left">
            {screen.name === "tab" ? (
              <BrandMark />
            ) : (
              <button
                type="button"
                className="v2-icon-btn"
                aria-label={s.back}
                title={s.back}
                onClick={goBack}
              >
                <ArrowLeft size={18} aria-hidden="true" />
              </button>
            )}
            <div className="v2-brand-copy">
              {screen.name === "tab" ? (
                <>
                  <span className="v2-brand-name">{t.appTitle}</span>
                  <span className="v2-brand-sub">{s.brandTagline}</span>
                </>
              ) : (
                <span className="v2-topbar-title">{screenTitle}</span>
              )}
            </div>
          </div>
          <div className="v2-topbar-actions">
            <button
              type="button"
              className="v2-lang-btn"
              onClick={() => setLang(lang === "en" ? "th" : "en")}
              aria-label={`Switch language / เปลี่ยนภาษา: ${lang === "en" ? "ไทย" : "English"}`}
            >
              {lang === "en" ? "ไทย" : "EN"}
            </button>
            {screen.name === "tab" && (
              <button
                type="button"
                className="v2-icon-btn"
                aria-label={t.settings}
                title={t.settings}
                onClick={() => navigate({ name: "settings" })}
              >
                <Settings size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {offline && (
          <div className="v2-offline" role="status">
            <WifiOff size={14} aria-hidden="true" />
            <span>{s.offlineBanner}</span>
          </div>
        )}

        <main className="v2-main" id="v2-main" tabIndex={0}>
          {screen.name === "tab" && screen.tab === "home" && (
            <HomeView
              lang={lang}
              t={t}
              s={s}
              from={from}
              to={to}
              onFromChange={setFrom}
              onToChange={setTo}
              onSwap={() => {
                setFrom(to);
                setTo(from);
              }}
              onPlan={() => {
                if (from && to) openPlan(from, to);
              }}
              active={activeSummary}
              onResumeActive={() => navigate({ name: "active" })}
              onCancelActive={() => setCancelActiveDialog(true)}
              favorites={resolvedFavorites}
              recents={resolvedRecents}
              isFavorite={isFavorite}
              onToggleFavorite={toggleFavorite}
              onSetFrom={setFrom}
              onSetTo={setTo}
              onOpenRecent={openRecent}
              onOpenSaved={() => goTab("saved")}
              onOpenExplore={() => goTab("explore")}
            />
          )}

          {screen.name === "tab" && screen.tab === "explore" && (
            <ExploreView
              from={from}
              to={to}
              lang={lang}
              t={t}
              s={s}
              isFavorite={isFavorite}
              onToggleFavorite={toggleFavorite}
              onSetFrom={setFrom}
              onSetTo={setTo}
              onOpenPlanner={() => goTab("home")}
              onPlan={() => {
                if (from && to) openPlan(from, to);
              }}
            />
          )}

          {screen.name === "tab" && screen.tab === "saved" && (
            <SavedView
              lang={lang}
              s={s}
              favorites={resolvedFavorites}
              recents={resolvedRecents}
              onRemoveFavorite={removeFavorite}
              onRemoveRecent={removeRecent}
              onUseFrom={(endpoint) => {
                setFrom(endpoint);
                goTab("home");
              }}
              onUseTo={(endpoint) => {
                setTo(endpoint);
                goTab("home");
              }}
              onOpenRecent={openRecent}
            />
          )}

          {screen.name === "settings" && (
            <SettingsView
              lang={lang}
              s={s}
              onClearData={() => setClearDataDialog(true)}
              onOpenHelp={() => navigate({ name: "help" })}
            />
          )}

          {screen.name === "help" && <HelpView lang={lang} s={s} />}

          {(screen.name === "plan" || screen.name === "detail") && planResult && (
            <>
              {planResult.status === "ok" && screen.name === "detail" && detailOption ? (
                <RouteDetailView
                  from={screen.from}
                  to={screen.to}
                  resolution={planResult.resolution}
                  option={detailOption}
                  lang={lang}
                  t={t}
                  s={s}
                  isFavorite={isFavorite}
                  onToggleFavorite={toggleFavorite}
                  activeExists={active !== null}
                  onStart={() => requestStart(screen.from, screen.to, detailOption.id)}
                />
              ) : (
                <PlanView
                  from={screen.from}
                  to={screen.to}
                  result={planResult}
                  lang={lang}
                  t={t}
                  s={s}
                  onOpenDetail={(alternativeId) =>
                    navigate({
                      name: "detail",
                      from: screen.from,
                      to: screen.to,
                      now: screen.now,
                      altId: alternativeId,
                    })
                  }
                />
              )}
            </>
          )}

          {screen.name === "active" && (
            <ActiveJourneyView
              model={activeModel}
              startedAt={active?.startedAt ?? activeNow}
              now={activeNow}
              manualStep={active?.manualStep ?? null}
              lang={lang}
              t={t}
              s={s}
              onManualStep={handleManualStep}
              onComplete={handleComplete}
              onCancelRequest={() => setCancelActiveDialog(true)}
            />
          )}
        </main>

        {showTabbar && (
          <nav className="v2-tabbar" aria-label={s.primaryNav}>
            {(
              [
                ["home", s.tabHome, House],
                ["explore", s.tabExplore, Compass],
                ["saved", s.tabSaved, Bookmark],
              ] as const
            ).map(([tab, label, Icon]) => {
              const activeTab = currentTab === tab;
              return (
                <button
                  key={tab}
                  type="button"
                  className={`v2-tab ${activeTab ? "is-active" : ""}`}
                  aria-current={activeTab ? "page" : undefined}
                  onClick={() => goTab(tab)}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        )}
      </div>

      <div className="v2-toast-wrap" role="status" aria-live="polite" aria-atomic="true">
        {toast && <div className="v2-toast">{toast}</div>}
      </div>

      <Dialog
        open={cancelActiveDialog}
        title={s.cancelConfirmTitle}
        body={s.cancelConfirmBody}
        confirmLabel={s.cancelJourney}
        cancelLabel={s.keepJourney}
        danger
        onConfirm={confirmCancelActive}
        onCancel={() => setCancelActiveDialog(false)}
      />

      <Dialog
        open={pendingStart !== null}
        title={s.replaceActiveTitle}
        body={s.replaceActiveBody}
        confirmLabel={s.replaceActiveConfirm}
        cancelLabel={s.cancelAction}
        onConfirm={() => {
          if (pendingStart) doStart(pendingStart.from, pendingStart.to, pendingStart.altId);
        }}
        onCancel={() => setPendingStart(null)}
      />

      <Dialog
        open={clearDataDialog}
        title={s.clearDataTitle}
        body={s.clearDataBody}
        confirmLabel={s.clearDataConfirm}
        cancelLabel={s.cancelAction}
        danger
        onConfirm={confirmClearData}
        onCancel={() => setClearDataDialog(false)}
      />
    </div>
  );
}
