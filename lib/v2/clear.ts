/**
 * Central list of local keys owned by Bangkok Transit, plus helpers to clear
 * only this app's user data from localStorage (leaving other apps/sites on the
 * same origin untouched).
 *
 * V2 modules store their data under `bts:v2:<name>`. The legacy list mirrors
 * the keys the current app writes (settings, language, live snapshot, alert,
 * recents, offline-warm markers, report/trip/walk caches).
 */

import { JOURNEY_STORAGE_KEY } from "./journey-store";
import { SAVED_STORAGE_KEY } from "./saved";
import { resolveStorage, V2_STORAGE_PREFIX, type StorageLike } from "./storage";

/** Every V2 data key. Keep in sync when new lib/v2 persisted modules are added. */
export const V2_LOCAL_KEYS = [SAVED_STORAGE_KEY, JOURNEY_STORAGE_KEY] as const;

/** Keys the pre-V2 app writes that belong to Bangkok Transit user data. */
export const LEGACY_LOCAL_KEYS = [
  "bts:settings:v1",
  "lang",
  "bts:stop-alert:v1",
  "bts:arrivals:v1",
  "bts:clock-offset:v1",
  "bts:map-warm:v2",
  "bts:map-warm:overview:v1",
  "bts:map-warm:upgrade:v1",
  "bts:search-recents:v1",
  "bts:install-hint-dismissed",
  "bts:map-context-reloads",
  "bts:report:saved:v1",
  "bts:trips:v1",
] as const;

/** Prefixed legacy keys (per-walk cache entries). */
export const LEGACY_LOCAL_PREFIXES = ["bts:walk:v1:"] as const;

export const BTS_LOCAL_PREFIX = "bts:";

export function isV2UserDataKey(key: string): boolean {
  return typeof key === "string" && key.startsWith(V2_STORAGE_PREFIX);
}

/** True for a key known to hold Bangkok Transit user data (V2 or legacy). */
export function isBtsUserDataKey(key: string): boolean {
  if (typeof key !== "string" || !key) return false;
  if (key === "lang" || key.startsWith(BTS_LOCAL_PREFIX) || key.startsWith(V2_STORAGE_PREFIX)) return true;
  if ((LEGACY_LOCAL_KEYS as readonly string[]).includes(key)) return true;
  return (LEGACY_LOCAL_PREFIXES as readonly string[]).some((prefix) => key.startsWith(prefix));
}

export interface ClearResult {
  /** Keys for which removeItem succeeded. */
  removed: string[];
  /** Keys whose removal threw. */
  failed: string[];
}

function enumerateKeys(storage: StorageLike): string[] {
  const keys: string[] = [];
  try {
    const length = typeof storage.length === "number" ? storage.length : 0;
    if (typeof storage.key === "function" && length > 0) {
      for (let index = 0; index < length; index++) {
        const key = storage.key(index);
        if (typeof key === "string") keys.push(key);
      }
    }
  } catch {
    // Enumeration is best effort; the explicit key lists are still removed.
  }
  return keys;
}

function removeKeys(storage: StorageLike | null, keys: Iterable<string>): ClearResult {
  const result: ClearResult = { removed: [], failed: [] };
  if (!storage) return result;
  const unique = new Set(keys);
  for (const key of unique) {
    try {
      storage.removeItem(key);
      result.removed.push(key);
    } catch {
      result.failed.push(key);
    }
  }
  return result;
}

/**
 * Remove only V2 data keys (all `bts:v2:*` keys, including any future V2
 * module not yet in the explicit list when the storage can enumerate keys).
 * Leaves legacy settings and other apps' keys alone.
 */
export function clearV2UserData(storage?: StorageLike | null): ClearResult {
  const store = resolveStorage(storage);
  if (!store) return { removed: [], failed: [] };
  const keys = new Set<string>(V2_LOCAL_KEYS);
  for (const key of enumerateKeys(store)) {
    if (isV2UserDataKey(key)) keys.add(key);
  }
  return removeKeys(store, keys);
}

/**
 * Remove all Bangkok Transit user data: V2 keys plus the known legacy keys
 * and prefixed legacy caches. Unrelated localStorage entries are untouched.
 */
export function clearAllBtsUserData(storage?: StorageLike | null): ClearResult {
  const store = resolveStorage(storage);
  if (!store) return { removed: [], failed: [] };
  const keys = new Set<string>([...V2_LOCAL_KEYS, ...LEGACY_LOCAL_KEYS]);
  for (const key of enumerateKeys(store)) {
    if (isBtsUserDataKey(key)) keys.add(key);
  }
  return removeKeys(store, keys);
}
