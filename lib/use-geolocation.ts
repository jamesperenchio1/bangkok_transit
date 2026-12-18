"use client";

import { useEffect, useRef, useState } from "react";
import { haversineMeters } from "@/lib/line-geometry";

/** A reading older than this is no longer evidence of where the rider is. */
const STALE_MS = 30_000;

/** A fix this far from the settled one is real movement, not GPS jitter. */
const SETTLE_METERS = 10;
/** Closer fixes still settle after this long, so a slow walker is not frozen. */
const SETTLE_MS = 2_000;
const SETTLE_MIN_METERS = 3;

const WATCH_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  // Long, so a slow fix is not reported as a failure.
  timeout: 30_000,
};

export interface GeoPosition {
  lat: number;
  lon: number;
  accuracy: number;
  /** Local receipt time, used to expire a reading when updates stop. */
  at: number;
}

export type GeoError = "denied" | "unsupported" | "timeout" | null;

export interface UseGeolocationResult {
  /** Latest fix. Poor-accuracy fixes are kept and shown with their uncertainty. */
  position: GeoPosition | null;
  /** Fix confirmed by movement (or a couple of seconds), for decisions and alerts. */
  settled: GeoPosition | null;
  error: GeoError;
}

/**
 * Tracks the user's position only after an explicit location action. Starting
 * a high-accuracy watch on page load prompts every visitor and wakes the GPS
 * even when they never ask where they are.
 *
 * Readings expire: a stopped watch is not a reason to keep acting on the last
 * coordinate as if it were current.
 */
export function useGeolocation(enabled = false): UseGeolocationResult {
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [settled, setSettled] = useState<GeoPosition | null>(null);
  const [error, setError] = useState<GeoError>(supported ? null : "unsupported");
  const settledRef = useRef<GeoPosition | null>(null);

  useEffect(() => {
    if (!enabled) return;
    if (!supported) return;

    let watchId: number | null = null;
    let staleTimer: number | null = null;
    let restartTimer: number | null = null;
    let tweenTimer: number | null = null;
    // Where the dot is drawn now, and the fix it is gliding to.
    let shown: GeoPosition | null = null;
    let tween: { from: GeoPosition; to: GeoPosition; start: number; length: number } | null = null;
    let lastFixAt = 0;
    let wakeLock: WakeLockSentinel | null = null;

    const stopTween = () => {
      if (tweenTimer !== null) window.clearInterval(tweenTimer);
      tweenTimer = null;
      tween = null;
    };

    // Glide the dot to each new fix over about the time between fixes instead
    // of jumping, at ~12 Hz so the page is not re-rendered every frame.
    const moveDot = (next: GeoPosition) => {
      const now = performance.now();
      const length = Math.min(Math.max(now - lastFixAt, 400), 2000);
      lastFixAt = now;
      // First fix, or a jump (resumed from background): do not fly across the city.
      if (!shown || haversineMeters([shown.lat, shown.lon], [next.lat, next.lon]) > 200) {
        stopTween();
        shown = next;
        setPosition(next);
        return;
      }
      tween = { from: shown, to: next, start: now, length };
      tweenTimer ??= window.setInterval(() => {
        if (!tween) return stopTween();
        const t = Math.min((performance.now() - tween.start) / tween.length, 1);
        const { from: a, to: b } = tween;
        shown = {
          lat: a.lat + (b.lat - a.lat) * t,
          lon: a.lon + (b.lon - a.lon) * t,
          accuracy: a.accuracy + (b.accuracy - a.accuracy) * t,
          at: b.at,
        };
        setPosition(shown);
        if (t >= 1) stopTween();
      }, 80);
    };

    const clearStaleTimer = () => {
      if (staleTimer !== null) window.clearTimeout(staleTimer);
      staleTimer = null;
    };
    const expire = () => {
      stopTween();
      shown = null;
      settledRef.current = null;
      setPosition(null);
      setSettled(null);
    };
    const armStaleTimer = () => {
      clearStaleTimer();
      staleTimer = window.setTimeout(expire, STALE_MS);
    };

    const onFix = (pos: GeolocationPosition) => {
      const next: GeoPosition = {
        lat: pos.coords.latitude,
        lon: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : Number.POSITIVE_INFINITY,
        at: Date.now(),
      };
      if (!Number.isFinite(next.lat) || !Number.isFinite(next.lon)) return;

      setError(null);
      moveDot(next);
      armStaleTimer();

      const prev = settledRef.current;
      const moved = prev ? haversineMeters([prev.lat, prev.lon], [next.lat, next.lon]) : Infinity;
      const elapsed = prev ? next.at - prev.at : Infinity;
      if (!prev || moved >= SETTLE_METERS || (elapsed >= SETTLE_MS && moved >= SETTLE_MIN_METERS)) {
        settledRef.current = next;
        setSettled(next);
      }
    };

    const onError = (err: GeolocationPositionError) => {
      // Do not leave an old coordinate on screen after the watch reports a
      // failure; the next good fix will bring it back.
      expire();
      clearStaleTimer();
      if (err.code === err.PERMISSION_DENIED) {
        setError("denied");
        return;
      }
      setError("timeout");
      // Some browsers (Safari) stop the watch after an error; re-arm it so
      // tracking never just quietly ends.
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      restartTimer = window.setTimeout(() => {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        watchId = null;
        start();
      }, 1_000);
    };

    const stop = () => {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      restartTimer = null;
      clearStaleTimer();
      expire();
    };
    const start = () => {
      if (watchId !== null || document.visibilityState === "hidden") return;
      watchId = navigator.geolocation.watchPosition(onFix, onError, WATCH_OPTIONS);
      void requestWake();
    };
    // Keep the screen on while tracking so the OS does not suspend it (battery
    // is not a concern here). The browser drops the lock when the tab hides.
    const requestWake = async () => {
      try {
        if (!navigator.wakeLock || wakeLock) return;
        wakeLock = await navigator.wakeLock.request("screen");
        wakeLock.addEventListener("release", () => (wakeLock = null));
      } catch {
        wakeLock = null;
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (restartTimer !== null) window.clearTimeout(restartTimer);
      stopTween();
      clearStaleTimer();
      void wakeLock?.release().catch(() => {});
    };
  }, [enabled, supported]);

  return { position, settled, error };
}
