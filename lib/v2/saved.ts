/**
 * Saved user data for V2: saved places/stations, saved routes, recent
 * journeys and the home/work presets.
 *
 * Pure data model plus a versioned localStorage wrapper. Nothing here stores
 * raw coordinates, live arrival times or ETAs: unknown fields (including any
 * legacy lat/lon/live values) are dropped whenever data is normalised, read,
 * imported or written.
 */

import { stationsByCode } from "@/data/stations";
import {
  createVersionedStore,
  isPlainObject,
  v2StorageKey,
  type ReadResult,
  type StorageLike,
  type WriteResult,
} from "./storage";

export const SAVED_STORAGE_NAME = "saved";
export const SAVED_STORAGE_KEY = v2StorageKey(SAVED_STORAGE_NAME);
export const SAVED_VERSION = 2;

export const MAX_SAVED_PLACES = 50;
export const MAX_SAVED_ROUTES = 30;
export const MAX_RECENT_JOURNEYS = 20;
export const MAX_LABEL_LENGTH = 80;
export const MAX_ROUTE_LABEL_LENGTH = 80;
export const MAX_DETAIL_LENGTH = 200;
export const MAX_ID_LENGTH = 100;

export type SavedPlaceKind = "station" | "place";

export interface SavedPlace {
  id: string;
  kind: SavedPlaceKind;
  /** Stable internal station code, or null for a label-only place. */
  stationCode: string | null;
  label: string;
  detail: string | null;
  createdAt: number;
  updatedAt: number;
}

/** A route endpoint: a station code (possibly null) plus a display label. */
export interface RouteEndpoint {
  code: string | null;
  label: string;
}

export interface SavedRoute {
  id: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  label: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RecentJourney {
  id: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  lastUsedAt: number;
}

export type PresetSlot = "home" | "work";

export interface SavedPreset {
  label: string;
  stationCode: string | null;
}

export interface SavedPresets {
  home: SavedPreset | null;
  work: SavedPreset | null;
}

export interface SavedData {
  places: SavedPlace[];
  routes: SavedRoute[];
  recents: RecentJourney[];
  presets: SavedPresets;
}

export function emptySavedData(): SavedData {
  return { places: [], routes: [], recents: [], presets: { home: null, work: null } };
}

// ---------------------------------------------------------------------------
// Normalisation helpers

function normalizeText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  if (collapsed.length <= maxLength) return collapsed;
  return collapsed.slice(0, maxLength).trim() || null;
}

function normalizeTimestamp(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

function cleanId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!id || id.length > MAX_ID_LENGTH) return null;
  return /^[A-Za-z0-9._:-]+$/.test(id) ? id : null;
}

let idCounter = 0;

function nextId(prefix: string, now: number): string {
  idCounter = (idCounter + 1) % 0x7fffffff;
  const time = Number.isFinite(now) ? Math.max(0, Math.floor(now)).toString(36) : "0";
  return `${prefix}_${time}_${idCounter.toString(36)}`;
}

function uniqueId(prefix: string, now: number, used: ReadonlySet<string>, preferred?: unknown): string {
  const preferredId = cleanId(preferred);
  if (preferredId && !used.has(preferredId)) return preferredId;
  let candidate = nextId(prefix, now);
  while (used.has(candidate)) candidate = nextId(prefix, now);
  return candidate;
}

export function isKnownStationCode(code: unknown): code is string {
  return typeof code === "string" && stationsByCode.has(code);
}

/** Validate and normalise one route endpoint: non-empty label, station code or null. */
export function sanitizeRouteEndpoint(value: unknown): RouteEndpoint | null {
  if (!isPlainObject(value)) return null;
  const label = normalizeText(value.label, MAX_LABEL_LENGTH);
  if (!label) return null;

  let code: string | null = null;
  if (value.code !== null && value.code !== undefined) {
    if (!isKnownStationCode(value.code)) return null;
    code = value.code;
  }
  return { code, label };
}

function endpointKey(endpoint: RouteEndpoint): string {
  return `${endpoint.code ?? ""}|${endpoint.label.toLowerCase()}`;
}

export function routeKey(origin: RouteEndpoint, destination: RouteEndpoint): string {
  return `${endpointKey(origin)}=>${endpointKey(destination)}`;
}

interface PlaceFields {
  kind: SavedPlaceKind;
  stationCode: string | null;
  label: string;
  detail: string | null;
}

function sanitizePlaceFields(source: Record<string, unknown>): PlaceFields | null {
  const rawCode = source.stationCode;
  let stationCode: string | null = null;
  if (rawCode !== null && rawCode !== undefined) {
    if (!isKnownStationCode(rawCode)) return null;
    stationCode = rawCode;
  }

  let kind: SavedPlaceKind;
  if (source.kind === "station" || source.kind === "place") {
    kind = source.kind;
  } else if (source.kind === undefined) {
    kind = stationCode ? "station" : "place";
  } else {
    return null;
  }
  if (kind === "station" && !stationCode) return null;

  let label = normalizeText(source.label, MAX_LABEL_LENGTH);
  if (!label && kind === "station" && stationCode) {
    const station = stationsByCode.get(stationCode);
    label = station ? station.nameEn : null;
  }
  if (!label) return null;

  const detail = typeof source.detail === "string" ? normalizeText(source.detail, MAX_DETAIL_LENGTH) : null;
  return { kind, stationCode, label, detail };
}

function placeKey(place: Pick<SavedPlace, "kind" | "stationCode" | "label">): string {
  if (place.kind === "station" && place.stationCode) return `station:${place.stationCode}`;
  return `place:${place.stationCode ?? ""}:${place.label.toLowerCase()}`;
}

function sanitizePreset(value: unknown): SavedPreset | null {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return null;

  let stationCode: string | null = null;
  if (value.stationCode !== null && value.stationCode !== undefined) {
    if (!isKnownStationCode(value.stationCode)) return null;
    stationCode = value.stationCode;
  }

  let label = normalizeText(value.label, MAX_LABEL_LENGTH);
  if (!label && stationCode) {
    const station = stationsByCode.get(stationCode);
    label = station ? station.nameEn : null;
  }
  if (!label) return null;
  return { label, stationCode };
}

// ---------------------------------------------------------------------------
// Version migration: v1 -> v2
//
// v1 used `places[].name` instead of `label`, `recents[].at` instead of
// `lastUsedAt`, and flat `home` / `work` records with a `name` field. The v2
// model uses labels, lastUsedAt and a `presets` object.

export function migrateSavedV1(value: unknown): unknown {
  if (!isPlainObject(value)) return value;

  const places = Array.isArray(value.places)
    ? value.places.map((raw) => {
        if (!isPlainObject(raw)) return raw;
        const { name, ...rest } = raw;
        return { ...rest, label: rest.label ?? name };
      })
    : [];

  const routes = Array.isArray(value.routes) ? value.routes : [];

  const recents = Array.isArray(value.recents)
    ? value.recents.map((raw) => {
        if (!isPlainObject(raw)) return raw;
        const { at, ...rest } = raw;
        return { ...rest, lastUsedAt: rest.lastUsedAt ?? at };
      })
    : [];

  const mapPreset = (raw: unknown): unknown => {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "string") return { label: raw, stationCode: null };
    if (!isPlainObject(raw)) return raw;
    const { name, ...rest } = raw;
    return { ...rest, label: rest.label ?? name };
  };

  const presets = isPlainObject(value.presets)
    ? value.presets
    : { home: mapPreset(value.home), work: mapPreset(value.work) };

  return { places, routes, recents, presets };
}

// ---------------------------------------------------------------------------
// Full-data normalisation

/**
 * Sanitise arbitrary parsed data into a valid SavedData: drops junk rows,
 * unknown station codes, duplicate ids/keys, raw coordinates and any other
 * unknown fields; caps each list. Never throws.
 */
export function normalizeSavedData(value: unknown, now: number = Date.now()): SavedData {
  if (!isPlainObject(value)) return emptySavedData();
  const fallbackTime = normalizeTimestamp(now, 0);

  const places: SavedPlace[] = [];
  const savedPlaceKeys = new Set<string>();
  const placeIds = new Set<string>();
  const rawPlaces = Array.isArray(value.places) ? value.places : [];
  for (const raw of rawPlaces) {
    if (places.length >= MAX_SAVED_PLACES) break;
    if (!isPlainObject(raw)) continue;
    const fields = sanitizePlaceFields(raw);
    if (!fields) continue;
    const key = placeKey(fields);
    if (savedPlaceKeys.has(key)) continue;
    const id = uniqueId("place", fallbackTime, placeIds, raw.id);
    placeIds.add(id);
    savedPlaceKeys.add(key);
    const createdAt = normalizeTimestamp(raw.createdAt, fallbackTime);
    const updatedAt = Math.max(createdAt, normalizeTimestamp(raw.updatedAt, createdAt));
    places.push({ id, ...fields, createdAt, updatedAt });
  }

  const routes: SavedRoute[] = [];
  const routeKeys = new Set<string>();
  const routeIds = new Set<string>();
  const rawRoutes = Array.isArray(value.routes) ? value.routes : [];
  for (const raw of rawRoutes) {
    if (routes.length >= MAX_SAVED_ROUTES) break;
    if (!isPlainObject(raw)) continue;
    const origin = sanitizeRouteEndpoint(raw.origin);
    const destination = sanitizeRouteEndpoint(raw.destination);
    if (!origin || !destination) continue;
    const key = routeKey(origin, destination);
    if (routeKeys.has(key)) continue;
    const id = uniqueId("route", fallbackTime, routeIds, raw.id);
    routeIds.add(id);
    routeKeys.add(key);
    const createdAt = normalizeTimestamp(raw.createdAt, fallbackTime);
    const updatedAt = Math.max(createdAt, normalizeTimestamp(raw.updatedAt, createdAt));
    const label = raw.label === null || raw.label === undefined ? null : normalizeText(raw.label, MAX_ROUTE_LABEL_LENGTH);
    routes.push({ id, origin, destination, label, createdAt, updatedAt });
  }

  const recents: RecentJourney[] = [];
  const recentKeys = new Set<string>();
  const recentIds = new Set<string>();
  const rawRecents = Array.isArray(value.recents) ? value.recents : [];
  const parsedRecents: RecentJourney[] = [];
  for (const raw of rawRecents) {
    if (!isPlainObject(raw)) continue;
    const origin = sanitizeRouteEndpoint(raw.origin);
    const destination = sanitizeRouteEndpoint(raw.destination);
    if (!origin || !destination) continue;
    const key = routeKey(origin, destination);
    if (recentKeys.has(key)) continue;
    recentKeys.add(key);
    const id = uniqueId("recent", fallbackTime, recentIds, raw.id);
    recentIds.add(id);
    const lastUsedAt = normalizeTimestamp(raw.lastUsedAt, fallbackTime);
    parsedRecents.push({ id, origin, destination, lastUsedAt });
  }
  parsedRecents.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
  for (const item of parsedRecents) {
    if (recents.length >= MAX_RECENT_JOURNEYS) break;
    recents.push(item);
  }

  const rawPresets = isPlainObject(value.presets) ? value.presets : {};
  const presets: SavedPresets = {
    home: sanitizePreset(rawPresets.home),
    work: sanitizePreset(rawPresets.work),
  };

  return { places, routes, recents, presets };
}

// ---------------------------------------------------------------------------
// Versioned storage

const savedStore = createVersionedStore<SavedData>({
  name: SAVED_STORAGE_NAME,
  version: SAVED_VERSION,
  validate: (value): value is SavedData => isPlainObject(value),
  migrations: { 1: migrateSavedV1 },
  fallback: emptySavedData,
});

export function loadSavedData(storage?: StorageLike | null): ReadResult<SavedData> {
  const result = savedStore.read(storage);
  if (result.status !== "ok") {
    return { ...result, value: emptySavedData() };
  }
  return { ...result, value: normalizeSavedData(result.value) };
}

export function saveSavedData(data: SavedData, storage?: StorageLike | null): WriteResult {
  const normalized = normalizeSavedData(data);
  return savedStore.write(normalized, storage);
}

export function clearSavedData(storage?: StorageLike | null): boolean {
  return savedStore.remove(storage);
}

// ---------------------------------------------------------------------------
// Pure mutation helpers

export interface SavedPlaceInput {
  id?: string;
  kind?: SavedPlaceKind;
  label?: string;
  stationCode?: string | null;
  detail?: string | null;
}

export function addSavedPlace(data: SavedData, input: SavedPlaceInput, now: number = Date.now()): SavedData {
  const base = normalizeSavedData(data, now);
  const fields = sanitizePlaceFields({
    kind: input.kind ?? (input.stationCode ? "station" : "place"),
    label: input.label,
    stationCode: input.stationCode ?? null,
    detail: input.detail ?? null,
  });
  if (!fields) return base;

  const time = normalizeTimestamp(now, 0);
  const key = placeKey(fields);
  const existing = base.places.find((place) => placeKey(place) === key);
  if (existing) {
    const updated: SavedPlace = {
      ...existing,
      ...fields,
      detail: input.detail === undefined ? existing.detail : fields.detail,
      updatedAt: Math.max(existing.updatedAt, time),
    };
    return {
      ...base,
      places: base.places.map((place) => (place.id === existing.id ? updated : place)),
    };
  }

  const usedIds = new Set(base.places.map((place) => place.id));
  const place: SavedPlace = {
    id: uniqueId("place", time, usedIds, input.id),
    ...fields,
    createdAt: time,
    updatedAt: time,
  };
  return { ...base, places: [place, ...base.places].slice(0, MAX_SAVED_PLACES) };
}

export interface SavedPlacePatch {
  label?: string;
  detail?: string | null;
  stationCode?: string | null;
  kind?: SavedPlaceKind;
}

export function updateSavedPlace(data: SavedData, id: string, patch: SavedPlacePatch, now: number = Date.now()): SavedData {
  const base = normalizeSavedData(data, now);
  const existing = base.places.find((place) => place.id === id);
  if (!existing) return base;

  const fields = sanitizePlaceFields({
    kind: patch.kind ?? existing.kind,
    label: patch.label ?? existing.label,
    stationCode: patch.stationCode !== undefined ? patch.stationCode : existing.stationCode,
    detail: patch.detail !== undefined ? patch.detail : existing.detail,
  });
  if (!fields) return base;

  const time = normalizeTimestamp(now, 0);
  const key = placeKey(fields);
  const updated: SavedPlace = {
    ...existing,
    ...fields,
    updatedAt: Math.max(existing.updatedAt, time),
  };
  const places = base.places
    .filter((place) => place.id === id || placeKey(place) !== key)
    .map((place) => (place.id === id ? updated : place));
  return { ...base, places };
}

export function removeSavedPlace(data: SavedData, id: string): SavedData {
  const base = normalizeSavedData(data);
  return { ...base, places: base.places.filter((place) => place.id !== id) };
}

export function getSavedPlace(data: SavedData, id: string): SavedPlace | undefined {
  return data.places.find((place) => place.id === id);
}

export interface SavedRouteInput {
  id?: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  label?: string | null;
}

export function addSavedRoute(data: SavedData, input: SavedRouteInput, now: number = Date.now()): SavedData {
  const base = normalizeSavedData(data, now);
  const origin = sanitizeRouteEndpoint(input.origin);
  const destination = sanitizeRouteEndpoint(input.destination);
  if (!origin || !destination) return base;

  const time = normalizeTimestamp(now, 0);
  const key = routeKey(origin, destination);
  const existing = base.routes.find((route) => routeKey(route.origin, route.destination) === key);
  if (existing) {
    const label =
      input.label === undefined
        ? existing.label
        : input.label === null
          ? null
          : normalizeText(input.label, MAX_ROUTE_LABEL_LENGTH);
    const updated: SavedRoute = {
      ...existing,
      origin,
      destination,
      label,
      updatedAt: Math.max(existing.updatedAt, time),
    };
    return { ...base, routes: base.routes.map((route) => (route.id === existing.id ? updated : route)) };
  }

  const usedIds = new Set(base.routes.map((route) => route.id));
  const route: SavedRoute = {
    id: uniqueId("route", time, usedIds, input.id),
    origin,
    destination,
    label: input.label === null || input.label === undefined ? null : normalizeText(input.label, MAX_ROUTE_LABEL_LENGTH),
    createdAt: time,
    updatedAt: time,
  };
  return { ...base, routes: [route, ...base.routes].slice(0, MAX_SAVED_ROUTES) };
}

export interface SavedRoutePatch {
  origin?: RouteEndpoint;
  destination?: RouteEndpoint;
  label?: string | null;
}

export function updateSavedRoute(data: SavedData, id: string, patch: SavedRoutePatch, now: number = Date.now()): SavedData {
  const base = normalizeSavedData(data, now);
  const existing = base.routes.find((route) => route.id === id);
  if (!existing) return base;

  const origin = patch.origin !== undefined ? sanitizeRouteEndpoint(patch.origin) : existing.origin;
  const destination = patch.destination !== undefined ? sanitizeRouteEndpoint(patch.destination) : existing.destination;
  if (!origin || !destination) return base;

  let label = existing.label;
  if (patch.label === null) label = null;
  else if (typeof patch.label === "string") label = normalizeText(patch.label, MAX_ROUTE_LABEL_LENGTH);

  const time = normalizeTimestamp(now, 0);
  const key = routeKey(origin, destination);
  const updated: SavedRoute = {
    ...existing,
    origin,
    destination,
    label,
    updatedAt: Math.max(existing.updatedAt, time),
  };
  const routes = base.routes
    .filter((route) => route.id === id || routeKey(route.origin, route.destination) !== key)
    .map((route) => (route.id === id ? updated : route));
  return { ...base, routes };
}

export function removeSavedRoute(data: SavedData, id: string): SavedData {
  const base = normalizeSavedData(data);
  return { ...base, routes: base.routes.filter((route) => route.id !== id) };
}

export interface RecentJourneyInput {
  id?: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
}

export function recordRecentJourney(data: SavedData, input: RecentJourneyInput, now: number = Date.now()): SavedData {
  const base = normalizeSavedData(data, now);
  const origin = sanitizeRouteEndpoint(input.origin);
  const destination = sanitizeRouteEndpoint(input.destination);
  if (!origin || !destination) return base;

  const time = normalizeTimestamp(now, 0);
  const key = routeKey(origin, destination);
  const remaining = base.recents.filter((item) => routeKey(item.origin, item.destination) !== key);
  const usedIds = new Set(remaining.map((item) => item.id));
  const recent: RecentJourney = {
    id: uniqueId("recent", time, usedIds, input.id),
    origin,
    destination,
    lastUsedAt: time,
  };
  const recents = [recent, ...remaining]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .slice(0, MAX_RECENT_JOURNEYS);
  return { ...base, recents };
}

export function removeRecentJourney(data: SavedData, journey: { origin: RouteEndpoint; destination: RouteEndpoint }): SavedData {
  const base = normalizeSavedData(data);
  const origin = sanitizeRouteEndpoint(journey.origin);
  const destination = sanitizeRouteEndpoint(journey.destination);
  if (!origin || !destination) return base;
  const key = routeKey(origin, destination);
  return { ...base, recents: base.recents.filter((item) => routeKey(item.origin, item.destination) !== key) };
}

export function clearRecentJourneys(data: SavedData): SavedData {
  return { ...normalizeSavedData(data), recents: [] };
}

export function setPreset(data: SavedData, slot: PresetSlot, preset: SavedPreset | null): SavedData {
  const base = normalizeSavedData(data);
  if (preset === null) {
    return { ...base, presets: { ...base.presets, [slot]: null } };
  }
  if (!isPlainObject(preset)) return base;
  const sanitized = sanitizePreset(preset);
  if (!sanitized) return base;
  return { ...base, presets: { ...base.presets, [slot]: sanitized } };
}

export function clearPreset(data: SavedData, slot: PresetSlot): SavedData {
  return setPreset(data, slot, null);
}

// ---------------------------------------------------------------------------
// Export / import

export const SAVED_EXPORT_FORMAT = "bts.saved";

export interface SavedExport {
  format: typeof SAVED_EXPORT_FORMAT;
  version: number;
  exportedAt: number;
  data: SavedData;
}

export function exportSaved(data: SavedData, now: number = Date.now()): SavedExport {
  return {
    format: SAVED_EXPORT_FORMAT,
    version: SAVED_VERSION,
    exportedAt: normalizeTimestamp(now, 0),
    data: normalizeSavedData(data, now),
  };
}

export function serializeSaved(data: SavedData, now: number = Date.now()): string {
  return JSON.stringify(exportSaved(data, now));
}

export type SavedImportResult = { ok: true; data: SavedData } | { ok: false; error: string };

/**
 * Validate an exported backup (string or parsed object) and return normalised
 * data. Wrong format, future versions, invalid JSON and non-object payloads
 * are rejected; known fields are sanitised through the same rules as storage.
 */
export function parseSavedExport(input: string | unknown, now: number = Date.now()): SavedImportResult {
  let value: unknown = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, error: "invalid json" };
    }
  }
  if (!isPlainObject(value)) return { ok: false, error: "invalid backup" };
  if (value.format !== SAVED_EXPORT_FORMAT) return { ok: false, error: "unsupported format" };

  const version = value.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: "invalid version" };
  }
  if (version > SAVED_VERSION) return { ok: false, error: "unsupported version" };

  let data: unknown = value.data;
  if (!isPlainObject(data)) return { ok: false, error: "invalid data" };

  if (version < SAVED_VERSION) {
    if (version !== 1) return { ok: false, error: "unsupported version" };
    try {
      data = migrateSavedV1(data);
    } catch {
      return { ok: false, error: "migration failed" };
    }
  }

  return { ok: true, data: normalizeSavedData(data, now) };
}
