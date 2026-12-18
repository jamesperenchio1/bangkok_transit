"use client";

import { stationsByCode } from "@/data/stations";
import type { Place } from "@/lib/google-places";
import { clearV2UserData } from "@/lib/v2/clear";
import type { Endpoint, EndpointRef, Favorite, RecentJourney, StoredActiveJourney } from "./types";
import { refKey } from "./types";

/**
 * Versioned, per-device state for V2. Every reader validates the stored shape
 * and drops malformed or stale rows instead of trusting whatever was in
 * localStorage; the version field lets a future schema change start clean.
 */

const ACTIVE_KEY = "bts:v2:active:v1";
const FAVORITES_KEY = "bts:v2:favorites:v1";
const RECENTS_KEY = "bts:v2:recent:v1";

const STORAGE_VERSION = 1;
const MAX_FAVORITES = 30;
const MAX_RECENTS = 10;

function readRaw(key: string): unknown {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: unknown): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode / storage full: the choice still works for this visit.
  }
}

function removeRaw(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // non-fatal
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sanitizePlace(value: unknown): Place | null {
  if (!isRecord(value)) return null;
  const { id, name, detail, kind, lat, lon } = value;
  if (typeof id !== "string" || !id.trim()) return null;
  if (typeof name !== "string" || !name.trim()) return null;
  if (typeof lat !== "number" || !Number.isFinite(lat)) return null;
  if (typeof lon !== "number" || !Number.isFinite(lon)) return null;
  return {
    id,
    name,
    detail: typeof detail === "string" ? detail : "",
    kind: typeof kind === "string" ? kind : "",
    lat,
    lon,
  };
}

export function sanitizeEndpointRef(value: unknown): EndpointRef | null {
  if (!isRecord(value)) return null;
  if (value.kind === "station") {
    if (typeof value.code !== "string" || !stationsByCode.has(value.code)) return null;
    return { kind: "station", code: value.code };
  }
  if (value.kind === "place") {
    const place = sanitizePlace(value.place);
    return place ? { kind: "place", place } : null;
  }
  return null;
}

export function resolveEndpointRef(ref: EndpointRef): Endpoint | null {
  if (ref.kind === "station") {
    const station = stationsByCode.get(ref.code);
    return station ? { kind: "station", station } : null;
  }
  return { kind: "place", place: ref.place };
}

export function loadFavorites(): Favorite[] {
  const raw = readRaw(FAVORITES_KEY);
  if (!isRecord(raw) || raw.version !== STORAGE_VERSION || !Array.isArray(raw.items)) return [];
  const out: Favorite[] = [];
  const seen = new Set<string>();
  for (const row of raw.items) {
    if (out.length >= MAX_FAVORITES) break;
    if (!isRecord(row)) continue;
    const endpoint = sanitizeEndpointRef(row.endpoint);
    if (!endpoint) continue;
    const key = refKey(endpoint);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: typeof row.id === "string" && row.id ? row.id : key,
      endpoint,
      addedAt: typeof row.addedAt === "number" && Number.isFinite(row.addedAt) ? row.addedAt : 0,
    });
  }
  return out;
}

export function saveFavorites(items: Favorite[]): void {
  writeRaw(FAVORITES_KEY, { version: STORAGE_VERSION, items: items.slice(0, MAX_FAVORITES) });
}

export function loadRecents(): RecentJourney[] {
  const raw = readRaw(RECENTS_KEY);
  if (!isRecord(raw) || raw.version !== STORAGE_VERSION || !Array.isArray(raw.items)) return [];
  const out: RecentJourney[] = [];
  const seen = new Set<string>();
  for (const row of raw.items) {
    if (out.length >= MAX_RECENTS) break;
    if (!isRecord(row)) continue;
    const from = sanitizeEndpointRef(row.from);
    const to = sanitizeEndpointRef(row.to);
    if (!from || !to) continue;
    const key = `${refKey(from)}>${refKey(to)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: typeof row.id === "string" && row.id ? row.id : key,
      from,
      to,
      at: typeof row.at === "number" && Number.isFinite(row.at) ? row.at : 0,
    });
  }
  return out;
}

export function saveRecents(items: RecentJourney[]): void {
  writeRaw(RECENTS_KEY, { version: STORAGE_VERSION, items: items.slice(0, MAX_RECENTS) });
}

export function loadActiveJourney(): StoredActiveJourney | null {
  const raw = readRaw(ACTIVE_KEY);
  if (!isRecord(raw) || raw.version !== STORAGE_VERSION) return null;
  const from = sanitizeEndpointRef(raw.from);
  const to = sanitizeEndpointRef(raw.to);
  if (!from || !to) return null;
  if (typeof raw.alternativeId !== "string" || !raw.alternativeId) return null;
  if (typeof raw.startedAt !== "number" || !Number.isFinite(raw.startedAt)) return null;
  const manualStep =
    typeof raw.manualStep === "number" && Number.isInteger(raw.manualStep) && raw.manualStep >= 0
      ? raw.manualStep
      : null;
  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : `j-${raw.startedAt}`,
    from,
    to,
    alternativeId: raw.alternativeId,
    startedAt: raw.startedAt,
    manualStep,
  };
}

export function saveActiveJourney(journey: StoredActiveJourney): void {
  writeRaw(ACTIVE_KEY, { version: STORAGE_VERSION, ...journey });
}

export function clearActiveJourney(): void {
  removeRaw(ACTIVE_KEY);
}

/**
 * Delete all V2 data owned by Bangkok Transit (saved items, recents, active
 * journey and any other `bts:v2:*` key). Legacy app settings and unrelated
 * origin data are left untouched. Returns the keys that could not be removed.
 */
export function clearAllV2Data(): string[] {
  return clearV2UserData().failed;
}
