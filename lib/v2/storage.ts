/**
 * Versioned local storage primitives for V2 offline data.
 *
 * Every V2 key lives under `bts:v2:` and stores a small JSON envelope:
 *
 *   { "version": 2, "data": ... }
 *
 * Reading never throws: blocked storage, corrupt JSON, a malformed envelope,
 * a newer schema version, a failing migration or failed validation all come
 * back as a status with a fresh fallback value. Writing never throws either:
 * quota and unavailable-storage failures are returned as a WriteResult.
 *
 * No runtime dependencies, no React, no storage access at import time.
 */

export const V2_STORAGE_PREFIX = "bts:v2:";

/** The subset of the Web Storage API these modules need. */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** Optional enumeration, used by the clear helpers. */
  key?(index: number): string | null;
  readonly length?: number;
}

/** Namespaced key for a V2 item. Accepts a bare name or an already-prefixed key. */
export function v2StorageKey(name: string): string {
  const bare = name.startsWith(V2_STORAGE_PREFIX) ? name.slice(V2_STORAGE_PREFIX.length) : name;
  return `${V2_STORAGE_PREFIX}${bare}`;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Resolve the storage to use. `undefined` means "the browser's localStorage"
 * (looked up lazily, because merely touching it throws in some privacy modes);
 * `null` means explicitly unavailable.
 */
export function resolveStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    const candidate = (globalThis as { localStorage?: StorageLike | null }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

export type ReadStatus =
  | "ok"
  | "missing"
  | "corrupt"
  | "invalid"
  | "migration-failed"
  | "unsupported-version"
  | "unavailable";

export interface ReadResult<T> {
  /** The valid value, or a fresh fallback whenever status is not "ok". */
  value: T;
  status: ReadStatus;
  /** Envelope version that was found on disk, or null for missing/unreadable data. */
  version: number | null;
  /** True when a migration ran (whether or not validation then passed). */
  migrated: boolean;
}

export type WriteFailureReason = "quota" | "unavailable" | "serialize" | "invalid";

export type WriteResult = { ok: true } | { ok: false; reason: WriteFailureReason };

export interface VersionedSchema<T> {
  /** Current schema version for the stored value. */
  version: number;
  /** Runtime check that a parsed/migrated value is usable. */
  validate: (value: unknown) => value is T;
  /**
   * Migrations keyed by the version they upgrade *from*:
   * `migrations[1]` turns v1 data into v2 data. Missing steps fail safely.
   */
  migrations?: Record<number, (data: unknown) => unknown>;
  /** Fresh default returned whenever no usable value can be read. */
  fallback: () => T;
}

interface StoredEnvelope {
  version: number;
  data: unknown;
}

function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

function failedRead<T>(schema: VersionedSchema<T>, status: ReadStatus, version: number | null = null, migrated = false): ReadResult<T> {
  return { value: schema.fallback(), status, version, migrated };
}

/**
 * Read and validate a versioned JSON value. Never throws.
 */
export function readVersionedJson<T>(key: string, schema: VersionedSchema<T>, storage?: StorageLike | null): ReadResult<T> {
  const store = resolveStorage(storage);
  if (!store) return failedRead(schema, "unavailable");

  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return failedRead(schema, "unavailable");
  }
  if (raw === null || raw === undefined) return failedRead(schema, "missing");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return failedRead(schema, "corrupt");
  }
  if (!isPlainObject(parsed)) return failedRead(schema, "corrupt");

  const version = parsed.version;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return failedRead(schema, "corrupt");
  if (!("data" in parsed)) return failedRead(schema, "corrupt");

  if (version > schema.version) {
    return failedRead(schema, "unsupported-version", version);
  }

  let data: unknown = parsed.data;
  let migrated = false;
  if (version < schema.version) {
    for (let from = version; from < schema.version; from++) {
      let step: ((value: unknown) => unknown) | undefined;
      try {
        step = schema.migrations?.[from];
      } catch {
        step = undefined;
      }
      if (typeof step !== "function") return failedRead(schema, "migration-failed", version, migrated);
      try {
        data = step(data);
      } catch {
        return failedRead(schema, "migration-failed", version, migrated);
      }
      migrated = true;
    }
  }

  let valid = false;
  try {
    valid = schema.validate(data);
  } catch {
    valid = false;
  }
  if (!valid) return failedRead(schema, "invalid", version, migrated);

  return { value: data as T, status: "ok", version: schema.version, migrated };
}

/**
 * Serialise a value in a versioned envelope and write it. Never throws.
 */
export function writeVersionedJson<T>(key: string, value: T, version: number, storage?: StorageLike | null): WriteResult {
  const store = resolveStorage(storage);
  if (!store) return { ok: false, reason: "unavailable" };
  if (value === undefined) return { ok: false, reason: "serialize" };

  let raw: string;
  try {
    const envelope: StoredEnvelope = { version, data: value };
    const encoded = JSON.stringify(envelope);
    if (typeof encoded !== "string") return { ok: false, reason: "serialize" };
    raw = encoded;
  } catch {
    return { ok: false, reason: "serialize" };
  }

  try {
    store.setItem(key, raw);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: isQuotaError(error) ? "quota" : "unavailable" };
  }
}

/** Remove one key, reporting whether storage accepted the operation. Never throws. */
export function removeStoredItem(key: string, storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export interface VersionedStoreOptions<T> extends VersionedSchema<T> {
  /** Bare V2 item name (e.g. "saved") or a full `bts:v2:` key. */
  name: string;
}

export interface VersionedStore<T> {
  key: string;
  schema: VersionedSchema<T>;
  read(storage?: StorageLike | null): ReadResult<T>;
  write(value: T, storage?: StorageLike | null): WriteResult;
  remove(storage?: StorageLike | null): boolean;
  /** Read, transform, and write back the transformed value when validation succeeds. */
  update(fn: (current: T) => T, storage?: StorageLike | null): { result: ReadResult<T>; write: WriteResult | null; value: T };
}

/**
 * A reusable namespaced, versioned JSON store bound to a schema. Pass a
 * StorageLike to bind it to a particular store (tests, other backends); leave
 * it out to use localStorage lazily in the browser.
 */
export function createVersionedStore<T>(options: VersionedStoreOptions<T>, defaultStorage?: StorageLike | null): VersionedStore<T> {
  const key = v2StorageKey(options.name);
  const schema: VersionedSchema<T> = {
    version: options.version,
    validate: options.validate,
    migrations: options.migrations,
    fallback: options.fallback,
  };

  const pick = (storage?: StorageLike | null): StorageLike | null | undefined => (storage === undefined ? defaultStorage : storage);

  const read = (storage?: StorageLike | null): ReadResult<T> => readVersionedJson(key, schema, pick(storage));

  const write = (value: T, storage?: StorageLike | null): WriteResult => {
    let valid = false;
    try {
      valid = schema.validate(value);
    } catch {
      valid = false;
    }
    if (!valid) return { ok: false, reason: "invalid" };
    return writeVersionedJson(key, value, schema.version, pick(storage));
  };

  return {
    key,
    schema,
    read,
    write,
    remove: (storage) => removeStoredItem(key, pick(storage)),
    update: (fn, storage) => {
      const result = read(storage);
      let next: T;
      try {
        next = fn(result.value);
      } catch {
        return { result, write: null, value: result.value };
      }
      if (next === result.value) return { result, write: null, value: result.value };
      return { result, write: write(next, storage), value: next };
    },
  };
}
