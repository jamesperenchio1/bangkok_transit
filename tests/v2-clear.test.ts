import { describe, expect, it } from "vitest";
import {
  LEGACY_LOCAL_KEYS,
  V2_LOCAL_KEYS,
  clearAllBtsUserData,
  clearV2UserData,
  isBtsUserDataKey,
  isV2UserDataKey,
} from "@/lib/v2/clear";
import { JOURNEY_STORAGE_KEY } from "@/lib/v2/journey-store";
import { SAVED_STORAGE_KEY } from "@/lib/v2/saved";
import type { StorageLike } from "@/lib/v2/storage";

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  failKeys = new Set<string>();
  get length(): number {
    return this.data.size;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    if (this.failKeys.has(key)) throw new Error("remove failed");
    this.data.delete(key);
  }
}

/** Storage without length/key enumeration. */
class OpaqueStorage implements StorageLike {
  data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

describe("central local key list", () => {
  it("lists the V2 keys under the bts:v2 namespace", () => {
    expect(V2_LOCAL_KEYS).toContain(SAVED_STORAGE_KEY);
    expect(V2_LOCAL_KEYS).toContain(JOURNEY_STORAGE_KEY);
    expect(V2_LOCAL_KEYS).toContain("bts:v2:saved");
    expect(V2_LOCAL_KEYS).toContain("bts:v2:journey");
    for (const key of V2_LOCAL_KEYS) expect(key.startsWith("bts:v2:")).toBe(true);
    expect(new Set(V2_LOCAL_KEYS).size).toBe(V2_LOCAL_KEYS.length);
  });

  it("classifies keys for isolation", () => {
    expect(isV2UserDataKey("bts:v2:saved")).toBe(true);
    expect(isV2UserDataKey("bts:v2:future-module")).toBe(true);
    expect(isV2UserDataKey("bts:settings:v1")).toBe(false);
    expect(isV2UserDataKey("other-app:token")).toBe(false);

    expect(isBtsUserDataKey("bts:v2:saved")).toBe(true);
    expect(isBtsUserDataKey("bts:settings:v1")).toBe(true);
    expect(isBtsUserDataKey("lang")).toBe(true);
    expect(isBtsUserDataKey("bts:walk:v1:abc")).toBe(true);
    expect(isBtsUserDataKey("other-app:token")).toBe(false);
    expect(isBtsUserDataKey("language")).toBe(false);
    expect(isBtsUserDataKey("")).toBe(false);
  });
});

describe("clearV2UserData", () => {
  it("removes V2 data including future bts:v2 keys, but leaves legacy and other apps alone", () => {
    const storage = new MemoryStorage();
    for (const key of [
      ...V2_LOCAL_KEYS,
      "bts:v2:future-module",
      "bts:settings:v1",
      "lang",
      "bts:walk:v1:abc",
      "other-app:token",
      "unrelated",
      "theme",
    ]) {
      storage.setItem(key, "value");
    }

    const result = clearV2UserData(storage);
    expect(new Set(result.removed)).toEqual(new Set([...V2_LOCAL_KEYS, "bts:v2:future-module"]));
    expect(result.failed).toEqual([]);
    expect([...storage.data.keys()].sort()).toEqual(["bts:settings:v1", "bts:walk:v1:abc", "lang", "other-app:token", "theme", "unrelated"]);
  });

  it("still removes the explicit V2 keys when storage cannot enumerate", () => {
    const storage = new OpaqueStorage();
    storage.setItem(SAVED_STORAGE_KEY, "x");
    storage.setItem(JOURNEY_STORAGE_KEY, "y");
    storage.setItem("other-app:token", "keep");
    const result = clearV2UserData(storage);
    expect(new Set(result.removed)).toEqual(new Set(V2_LOCAL_KEYS));
    expect([...storage.data.keys()]).toEqual(["other-app:token"]);
  });

  it("never throws when storage is unavailable or removal fails", () => {
    expect(clearV2UserData(null)).toEqual({ removed: [], failed: [] });
    const storage = new MemoryStorage();
    storage.setItem(SAVED_STORAGE_KEY, "x");
    storage.setItem("other-app:token", "keep");
    storage.failKeys.add(SAVED_STORAGE_KEY);
    const result = clearV2UserData(storage);
    expect(result.failed).toContain(SAVED_STORAGE_KEY);
    expect(result.removed).not.toContain(SAVED_STORAGE_KEY);
    expect(storage.data.has("other-app:token")).toBe(true);
  });
});

describe("clearAllBtsUserData", () => {
  it("removes V2 and legacy Bangkok Transit data, leaving other apps untouched", () => {
    const storage = new MemoryStorage();
    const keep = ["other-app:token", "settings", "unrelated-key", "bts-notes"];
    for (const key of [
      ...V2_LOCAL_KEYS,
      ...LEGACY_LOCAL_KEYS,
      "bts:walk:v1:abc",
      "bts:walk:v1:def",
      "bts:future-legacy-key",
      ...keep,
    ]) {
      storage.setItem(key, "value");
    }

    const result = clearAllBtsUserData(storage);
    expect(result.failed).toEqual([]);
    expect([...storage.data.keys()].sort()).toEqual([...keep].sort());
    expect(storage.data.has("bts:settings:v1")).toBe(false);
    expect(storage.data.has("lang")).toBe(false);
    expect(storage.data.has("bts:search-recents:v1")).toBe(false);
    expect(storage.data.has("bts:walk:v1:abc")).toBe(false);
    expect(storage.data.has("bts:v2:saved")).toBe(false);
    expect(storage.data.has("bts:v2:journey")).toBe(false);
  });

  it("handles opaque storage, unavailable storage and failing removals without throwing", () => {
    const opaque = new OpaqueStorage();
    opaque.setItem(SAVED_STORAGE_KEY, "x");
    opaque.setItem("bts:settings:v1", "y");
    opaque.setItem("other-app:token", "keep");
    const opaqueResult = clearAllBtsUserData(opaque);
    expect(opaqueResult.failed).toEqual([]);
    expect([...opaque.data.keys()]).toEqual(["other-app:token"]);

    expect(clearAllBtsUserData(null)).toEqual({ removed: [], failed: [] });

    const failing = new MemoryStorage();
    failing.setItem("bts:settings:v1", "y");
    failing.setItem("other-app:token", "keep");
    failing.failKeys.add("bts:settings:v1");
    const result = clearAllBtsUserData(failing);
    expect(result.failed).toContain("bts:settings:v1");
    expect(result.removed).not.toContain("bts:settings:v1");
    expect(failing.data.has("other-app:token")).toBe(true);
  });
});
