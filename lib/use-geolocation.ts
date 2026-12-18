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
  timeout: 15_000,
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

    const clearStaleTimer = () => {
      if (staleTimer !== null) window.clearTimeout(staleTimer);
      staleTimer = null;
    };
    const expire = () => {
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
      setPosition(next);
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
      if (err.code === err.PERMISSION_DENIED) setError("denied");
      else if (err.code === err.TIMEOUT) setError("timeout");
      else setError("timeout");
    };

    const stop = () => {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      clearStaleTimer();
      expire();
    };
    const start = () => {
      if (watchId !== null || document.visibilityState === "hidden") return;
      watchId = navigator.geolocation.watchPosition(onFix, onError, WATCH_OPTIONS);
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
      clearStaleTimer();
    };
  }, [enabled, supported]);

  return { position, settled, error };
}
