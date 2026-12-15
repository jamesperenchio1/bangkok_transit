/**
 * Versioned persistence for the rider's active journey.
 *
 * Only plan identifiers, endpoints, the current step, timestamps and status
 * are stored. Live arrival times, ETAs and coordinates are deliberately never
 * persisted: restoring a journey trusts the saved step/plan only, and the UI
 * fetches live data fresh after hydrating.
 */

import {
  createVersionedStore,
  isPlainObject,
  v2StorageKey,
  type StorageLike,
  type WriteResult,
} from "./storage";
import { sanitizeRouteEndpoint, type RouteEndpoint } from "./saved";

export const JOURNEY_STORAGE_NAME = "journey";
export const JOURNEY_STORAGE_KEY = v2StorageKey(JOURNEY_STORAGE_NAME);
export const JOURNEY_VERSION = 1;

/** A journey older than this is stale and is not restored. */
export const JOURNEY_STALE_MS = 6 * 60 * 60 * 1000;
export const MAX_JOURNEY_STEPS = 500;
export const MAX_JOURNEY_ID_LENGTH = 120;
export const MAX_JOURNEY_PLAN_ID_LENGTH = 200;

export type JourneyStatus = "active" | "completed" | "cancelled";

export interface ActiveJourney {
  id: string;
  planId: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  stepCount: number;
  stepIndex: number;
  startedAt: number;
  updatedAt: number;
  status: JourneyStatus;
  completedAt: number | null;
  cancelledAt: number | null;
}

export interface JourneyPlanRef {
  planId: string;
  origin: RouteEndpoint;
  destination: RouteEndpoint;
  stepCount: number;
}

function normalizeTimestamp(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.floor(value);
}

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > maxLength) return null;
  return text;
}

let journeyIdCounter = 0;

function nextJourneyId(now: number): string {
  journeyIdCounter = (journeyIdCounter + 1) % 0x7fffffff;
  return `journey_${Math.floor(now).toString(36)}_${journeyIdCounter.toString(36)}`;
}

/**
 * Validate stored journey data, stripping anything that is not part of the
 * plan/step model (including any persisted live times or coordinates).
 * Returns null for corrupt or out-of-range data. Never throws.
 */
export function sanitizeJourney(value: unknown): ActiveJourney | null {
  if (!isPlainObject(value)) return null;

  const id = cleanString(value.id, MAX_JOURNEY_ID_LENGTH);
  const planId = cleanString(value.planId, MAX_JOURNEY_PLAN_ID_LENGTH);
  if (!id || !planId) return null;

  const origin = sanitizeRouteEndpoint(value.origin);
  const destination = sanitizeRouteEndpoint(value.destination);
  if (!origin || !destination) return null;

  const stepCount = value.stepCount;
  const stepIndex = value.stepIndex;
  if (typeof stepCount !== "number" || !Number.isInteger(stepCount) || stepCount < 1 || stepCount > MAX_JOURNEY_STEPS) {
    return null;
  }
  if (typeof stepIndex !== "number" || !Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= stepCount) {
    return null;
  }

  const startedAt = normalizeTimestamp(value.startedAt);
  if (startedAt === null) return null;
  const updatedAtRaw = normalizeTimestamp(value.updatedAt);
  const updatedAt = Math.max(startedAt, updatedAtRaw ?? startedAt);

  const status = value.status;
  if (status !== "active" && status !== "completed" && status !== "cancelled") return null;

  if (status === "active") {
    return {
      id,
      planId,
      origin,
      destination,
      stepCount,
      stepIndex,
      startedAt,
      updatedAt,
      status,
      completedAt: null,
      cancelledAt: null,
    };
  }

  if (status === "completed") {
    const completedAt = normalizeTimestamp(value.completedAt) ?? updatedAt;
    return {
      id,
      planId,
      origin,
      destination,
      stepCount,
      stepIndex,
      startedAt,
      updatedAt: Math.max(updatedAt, completedAt),
      status,
      completedAt,
      cancelledAt: null,
    };
  }

  const cancelledAt = normalizeTimestamp(value.cancelledAt) ?? updatedAt;
  return {
    id,
    planId,
    origin,
    destination,
    stepCount,
    stepIndex,
    startedAt,
    updatedAt: Math.max(updatedAt, cancelledAt),
    status,
    completedAt: null,
    cancelledAt,
  };
}

/** Start a new active journey at step 0. Returns null when the plan reference is invalid. */
export function startJourney(plan: JourneyPlanRef, now: number = Date.now()): ActiveJourney | null {
  if (!isPlainObject(plan)) return null;
  const time = normalizeTimestamp(now);
  if (time === null) return null;
  const planId = cleanString(plan.planId, MAX_JOURNEY_PLAN_ID_LENGTH);
  if (!planId) return null;
  const origin = sanitizeRouteEndpoint(plan.origin);
  const destination = sanitizeRouteEndpoint(plan.destination);
  if (!origin || !destination) return null;
  if (typeof plan.stepCount !== "number" || !Number.isInteger(plan.stepCount) || plan.stepCount < 1 || plan.stepCount > MAX_JOURNEY_STEPS) {
    return null;
  }

  return sanitizeJourney({
    id: nextJourneyId(time),
    planId,
    origin,
    destination,
    stepCount: plan.stepCount,
    stepIndex: 0,
    startedAt: time,
    updatedAt: time,
    status: "active",
    completedAt: null,
    cancelledAt: null,
  });
}

function transitionTime(journey: ActiveJourney, now: number): number {
  const time = normalizeTimestamp(now) ?? journey.updatedAt;
  return Math.max(journey.updatedAt, time);
}

/** Move one step forward; a no-op once completed/cancelled or at the last step. */
export function advanceJourney(journey: ActiveJourney, now: number = Date.now()): ActiveJourney {
  if (journey.status !== "active" || journey.stepIndex >= journey.stepCount - 1) return journey;
  return { ...journey, stepIndex: journey.stepIndex + 1, updatedAt: transitionTime(journey, now) };
}

/** Move one step back; a no-op once completed/cancelled or at step 0. */
export function backJourney(journey: ActiveJourney, now: number = Date.now()): ActiveJourney {
  if (journey.status !== "active" || journey.stepIndex <= 0) return journey;
  return { ...journey, stepIndex: journey.stepIndex - 1, updatedAt: transitionTime(journey, now) };
}

/** Mark an active journey completed. Finished journeys are left unchanged. */
export function completeJourney(journey: ActiveJourney, now: number = Date.now()): ActiveJourney {
  if (journey.status !== "active") return journey;
  const time = transitionTime(journey, now);
  return { ...journey, status: "completed", completedAt: time, cancelledAt: null, updatedAt: time };
}

/** Cancel an active journey. Finished journeys are left unchanged. */
export function cancelJourney(journey: ActiveJourney, now: number = Date.now()): ActiveJourney {
  if (journey.status !== "active") return journey;
  const time = transitionTime(journey, now);
  return { ...journey, status: "cancelled", cancelledAt: time, completedAt: null, updatedAt: time };
}

/**
 * Expiry/stale rule: an active journey older than `maxAgeMs` (default 6 h from
 * startedAt) is stale; a completed or cancelled journey is stale once its
 * finished time is older than `maxAgeMs`.
 */
export function isJourneyExpired(journey: ActiveJourney, now: number = Date.now(), maxAgeMs: number = JOURNEY_STALE_MS): boolean {
  if (typeof now !== "number" || !Number.isFinite(now)) return false;
  if (typeof maxAgeMs !== "number" || !Number.isFinite(maxAgeMs) || maxAgeMs < 0) return false;
  const reference =
    journey.status === "completed"
      ? (journey.completedAt ?? journey.updatedAt)
      : journey.status === "cancelled"
        ? (journey.cancelledAt ?? journey.updatedAt)
        : journey.startedAt;
  return now - reference > maxAgeMs;
}

// ---------------------------------------------------------------------------
// Versioned storage

type StoredJourney = ActiveJourney | null;

const journeyStore = createVersionedStore<StoredJourney>({
  name: JOURNEY_STORAGE_NAME,
  version: JOURNEY_VERSION,
  validate: (value): value is StoredJourney => value === null || sanitizeJourney(value) !== null,
  fallback: () => null,
});

export type JourneyHydrationStatus = "empty" | "restored" | "expired" | "corrupt" | "unavailable";

export interface JourneyHydration {
  journey: ActiveJourney | null;
  status: JourneyHydrationStatus;
}

/**
 * Read the persisted journey safely. Corrupt, expired and unsupported data is
 * discarded (removed from storage) and yields null. Never throws; never
 * returns live times because only the plan/step fields are restored.
 */
export function hydrateJourney(
  storage?: StorageLike | null,
  now: number = Date.now(),
  maxAgeMs: number = JOURNEY_STALE_MS,
): JourneyHydration {
  const result = journeyStore.read(storage);
  if (result.status === "missing") return { journey: null, status: "empty" };
  if (result.status === "unavailable") return { journey: null, status: "unavailable" };
  if (result.status !== "ok") {
    journeyStore.remove(storage);
    return { journey: null, status: "corrupt" };
  }

  const value = result.value;
  if (value === null) {
    return result.migrated ? { journey: null, status: "corrupt" } : { journey: null, status: "empty" };
  }
  const journey = sanitizeJourney(value);
  if (!journey) {
    journeyStore.remove(storage);
    return { journey: null, status: "corrupt" };
  }
  if (isJourneyExpired(journey, now, maxAgeMs)) {
    journeyStore.remove(storage);
    return { journey: null, status: "expired" };
  }
  return { journey, status: "restored" };
}

export function writeJourney(journey: ActiveJourney, storage?: StorageLike | null): WriteResult {
  const sanitized = sanitizeJourney(journey);
  if (!sanitized) return { ok: false, reason: "invalid" };
  return journeyStore.write(sanitized, storage);
}

export function clearStoredJourney(storage?: StorageLike | null): boolean {
  return journeyStore.remove(storage);
}

export interface JourneyStore {
  hydrate(now?: number, maxAgeMs?: number): JourneyHydration;
  save(journey: ActiveJourney): WriteResult;
  start(plan: JourneyPlanRef, now?: number): ActiveJourney | null;
  advance(now?: number): ActiveJourney | null;
  back(now?: number): ActiveJourney | null;
  complete(now?: number): ActiveJourney | null;
  cancel(now?: number): ActiveJourney | null;
  clear(): boolean;
}

/**
 * A convenience wrapper for the UI: the pure transitions above plus best-effort
 * persistence. Every method hydrates the current journey fresh, never reuses a
 * cached or stale copy, and ignores storage failures so the trip can continue
 * this visit even if storage is blocked or full.
 */
export function createJourneyStore(storage?: StorageLike | null): JourneyStore {
  const bound = storage;

  const persist = (journey: ActiveJourney): ActiveJourney => {
    writeJourney(journey, bound);
    return journey;
  };

  const transition = (
    kind: "advance" | "back" | "complete" | "cancel",
    now?: number,
  ): ActiveJourney | null => {
    const time = now ?? Date.now();
    const { journey } = hydrateJourney(bound, time);
    if (!journey) return null;
    const next =
      kind === "advance"
        ? advanceJourney(journey, time)
        : kind === "back"
          ? backJourney(journey, time)
          : kind === "complete"
            ? completeJourney(journey, time)
            : cancelJourney(journey, time);
    if (next === journey) return journey;
    return persist(next);
  };

  return {
    hydrate: (now, maxAgeMs) => hydrateJourney(bound, now, maxAgeMs),
    save: (journey) => writeJourney(journey, bound),
    start: (plan, now) => {
      const journey = startJourney(plan, now);
      return journey ? persist(journey) : null;
    },
    advance: (now) => transition("advance", now),
    back: (now) => transition("back", now),
    complete: (now) => transition("complete", now),
    cancel: (now) => transition("cancel", now),
    clear: () => clearStoredJourney(bound),
  };
}

/** The default browser-bound journey store; lazy storage lookup happens per call. */
export const journeyStoreApi: JourneyStore = createJourneyStore(undefined);
