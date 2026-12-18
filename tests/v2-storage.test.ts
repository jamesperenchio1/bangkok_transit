import { describe, expect, it } from "vitest";
import {
  V2_STORAGE_PREFIX,
  createVersionedStore,
  readVersionedJson,
  removeStoredItem,
  resolveStorage,
  v2StorageKey,
  writeVersionedJson,
  type StorageLike,
  type VersionedSchema,
} from "@/lib/v2/storage";

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  getItemThrows = false;
  setItemError: unknown = null;
  removeItemThrows = false;

  get length(): number {
    return this.data.size;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.getItemThrows) throw new Error("blocked");
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    if (this.setItemError) throw this.setItemError;
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    if (this.removeItemThrows) throw new Error("remove failed");
    this.data.delete(key);
  }
}

interface Value {
  count: number;
  label: string;
}

const schemaV2: VersionedSchema<Value> = {
  version: 2,
  validate: (value): value is Value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const v = value as Record<string, unknown>;
    return typeof v.count === "number" && typeof v.label === "string";
  },
  fallback: () => ({ count: 0, label: "fallback" }),
};

describe("v2 storage keys", () => {
  it("namespaces keys under bts:v2 and does not double-prefix", () => {
    expect(V2_STORAGE_PREFIX).toBe("bts:v2:");
    expect(v2StorageKey("saved")).toBe("bts:v2:saved");
    expect(v2StorageKey("bts:v2:saved")).toBe("bts:v2:saved");
  });
});

describe("readVersionedJson / writeVersionedJson", () => {
  it("round-trips a valid value inside a versioned envelope", () => {
    const storage = new MemoryStorage();
    expect(writeVersionedJson("bts:v2:test", { count: 3, label: "ok" }, 2, storage)).toEqual({ ok: true });
    expect(JSON.parse(storage.data.get("bts:v2:test")!)).toEqual({ version: 2, data: { count: 3, label: "ok" } });
    const result = readVersionedJson("bts:v2:test", schemaV2, storage);
    expect(result).toEqual({ value: { count: 3, label: "ok" }, status: "ok", version: 2, migrated: false });
  });

  it("returns a fresh fallback for missing, corrupt, invalid and unreadable data without throwing", () => {
    const storage = new MemoryStorage();
    expect(readVersionedJson("bts:v2:test", schemaV2, storage)).toMatchObject({
      value: { count: 0, label: "fallback" },
      status: "missing",
      version: null,
      migrated: false,
    });

    for (const raw of ["not json", "", "[]", "null", "42", '"text"', "{}", '{"version":2}', '{"version":0,"data":{}}', '{"version":"2","data":{}}', '{"version":1.5,"data":{}}']) {
      storage.data.set("bts:v2:test", raw);
      const result = readVersionedJson("bts:v2:test", schemaV2, storage);
      expect(result.status).toBe("corrupt");
      expect(result.value).toEqual({ count: 0, label: "fallback" });
    }

    storage.data.set("bts:v2:test", JSON.stringify({ version: 2, data: { count: "nope", label: "x" } }));
    expect(readVersionedJson("bts:v2:test", schemaV2, storage).status).toBe("invalid");

    storage.getItemThrows = true;
    expect(readVersionedJson("bts:v2:test", schemaV2, storage)).toMatchObject({ status: "unavailable", value: { count: 0, label: "fallback" } });
  });

  it("returns fresh fallback objects, not a shared mutable default", () => {
    const storage = new MemoryStorage();
    const first = readVersionedJson("bts:v2:test", schemaV2, storage).value;
    first.count = 99;
    expect(readVersionedJson("bts:v2:test", schemaV2, storage).value.count).toBe(0);
  });

  it("treats explicit null or missing browser storage as unavailable and never throws", () => {
    expect(readVersionedJson("bts:v2:test", schemaV2, null).status).toBe("unavailable");
    expect(writeVersionedJson("bts:v2:test", { count: 1, label: "a" }, 2, null)).toEqual({ ok: false, reason: "unavailable" });
    expect(resolveStorage(null)).toBeNull();
    expect(removeStoredItem("bts:v2:test", null)).toBe(false);
  });

  it("migrates step by step from older versions and validates afterwards", () => {
    const storage = new MemoryStorage();
    storage.data.set("bts:v2:test", JSON.stringify({ version: 1, data: { n: "5", name: "old" } }));
    const schemaV3: VersionedSchema<Value> = {
      version: 3,
      validate: schemaV2.validate,
      migrations: {
        1: (data) => {
          const record = data as Record<string, unknown>;
          return { count: Number(record.n), label: record.name };
        },
        2: (data) => ({ ...(data as Record<string, unknown>), label: `${(data as Value).label}!` }),
      },
      fallback: schemaV2.fallback,
    };
    const result = readVersionedJson("bts:v2:test", schemaV3, storage);
    expect(result).toEqual({ value: { count: 5, label: "old!" }, status: "ok", version: 3, migrated: true });
  });

  it("fails safely on missing or throwing migrations", () => {
    const storage = new MemoryStorage();
    storage.data.set("bts:v2:test", JSON.stringify({ version: 1, data: { n: 1 } }));
    const missing = readVersionedJson("bts:v2:test", { ...schemaV2, migrations: {} }, storage);
    expect(missing.status).toBe("migration-failed");
    expect(missing.migrated).toBe(false);
    expect(missing.value).toEqual({ count: 0, label: "fallback" });

    const throwing = readVersionedJson(
      "bts:v2:test",
      {
        ...schemaV2,
        migrations: {
          1: () => {
            throw new Error("boom");
          },
        },
      },
      storage,
    );
    expect(throwing.status).toBe("migration-failed");
    expect(throwing.migrated).toBe(false);

    const invalidAfter = readVersionedJson(
      "bts:v2:test",
      { ...schemaV2, migrations: { 1: () => ({ wrong: true }) } },
      storage,
    );
    expect(invalidAfter.status).toBe("invalid");
    expect(invalidAfter.migrated).toBe(true);
  });

  it("refuses newer versions instead of guessing", () => {
    const storage = new MemoryStorage();
    storage.data.set("bts:v2:test", JSON.stringify({ version: 9, data: { count: 1, label: "future" } }));
    const result = readVersionedJson("bts:v2:test", schemaV2, storage);
    expect(result).toMatchObject({ status: "unsupported-version", version: 9, migrated: false });
    expect(result.value).toEqual({ count: 0, label: "fallback" });
  });

  it("reports quota errors and other write failures instead of throwing", () => {
    const storage = new MemoryStorage();
    const quota = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    storage.setItemError = quota;
    expect(writeVersionedJson("k", { count: 1, label: "a" }, 1, storage)).toEqual({ ok: false, reason: "quota" });

    const legacyQuota = Object.assign(new Error("full"), { code: 22 });
    storage.setItemError = legacyQuota;
    expect(writeVersionedJson("k", { count: 1, label: "a" }, 1, storage)).toEqual({ ok: false, reason: "quota" });

    storage.setItemError = Object.assign(new Error("blocked"), { name: "SecurityError" });
    expect(writeVersionedJson("k", { count: 1, label: "a" }, 1, storage)).toEqual({ ok: false, reason: "unavailable" });

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    storage.setItemError = null;
    expect(writeVersionedJson("k", circular, 1, storage)).toEqual({ ok: false, reason: "serialize" });
    expect(writeVersionedJson("k", undefined, 1, storage)).toEqual({ ok: false, reason: "serialize" });
  });

  it("removeStoredItem swallows storage errors", () => {
    const storage = new MemoryStorage();
    storage.data.set("k", "v");
    expect(removeStoredItem("k", storage)).toBe(true);
    expect(storage.data.has("k")).toBe(false);
    storage.removeItemThrows = true;
    expect(removeStoredItem("k", storage)).toBe(false);
  });
});

describe("createVersionedStore", () => {
  it("binds a namespaced key, validates on write and updates atomically", () => {
    const storage = new MemoryStorage();
    const store = createVersionedStore<Value>(
      {
        name: "sample",
        version: 1,
        validate: schemaV2.validate,
        fallback: () => ({ count: 0, label: "fallback" }),
      },
      storage,
    );
    expect(store.key).toBe("bts:v2:sample");
    expect(store.read().status).toBe("missing");

    // Invalid values are rejected before touching storage.
    expect(store.write({ count: 1, label: 2 } as unknown as Value)).toEqual({ ok: false, reason: "invalid" });
    expect(storage.data.size).toBe(0);

    expect(store.write({ count: 1, label: "one" })).toEqual({ ok: true });
    expect(store.read().value).toEqual({ count: 1, label: "one" });

    const updated = store.update((current) => ({ ...current, count: current.count + 1 }));
    expect(updated.write).toEqual({ ok: true });
    expect(updated.value).toEqual({ count: 2, label: "one" });
    expect(store.read().value).toEqual({ count: 2, label: "one" });
  });

  it("update returns no write when the callback returns the same value or throws", () => {
    const storage = new MemoryStorage();
    const store = createVersionedStore<Value>(
      { name: "sample", version: 1, validate: schemaV2.validate, fallback: () => ({ count: 0, label: "fallback" }) },
      storage,
    );
    store.write({ count: 3, label: "three" });
    const same = store.update((current) => current);
    expect(same.write).toBeNull();
    const threw = store.update(() => {
      throw new Error("nope");
    });
    expect(threw.write).toBeNull();
    expect(threw.value).toEqual({ count: 3, label: "three" });
    expect(store.remove()).toBe(true);
    expect(store.read().status).toBe("missing");
  });
});
