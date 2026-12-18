import { describe, expect, it } from "vitest";
import {
  MAX_RECENT_JOURNEYS,
  MAX_SAVED_PLACES,
  MAX_SAVED_ROUTES,
  SAVED_EXPORT_FORMAT,
  SAVED_STORAGE_KEY,
  SAVED_VERSION,
  addSavedPlace,
  addSavedRoute,
  clearPreset,
  clearRecentJourneys,
  clearSavedData,
  emptySavedData,
  exportSaved,
  loadSavedData,
  migrateSavedV1,
  normalizeSavedData,
  parseSavedExport,
  recordRecentJourney,
  removeRecentJourney,
  removeSavedPlace,
  removeSavedRoute,
  saveSavedData,
  serializeSaved,
  setPreset,
  updateSavedPlace,
  updateSavedRoute,
} from "@/lib/v2/saved";
import type { StorageLike } from "@/lib/v2/storage";

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  setItemError: unknown = null;
  getItemThrows = false;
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
    this.data.delete(key);
  }
}

const endpoint = (code: string | null, label: string) => ({ code, label });

function collectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out.add(key);
      collectKeys(item, out);
    }
  }
  return out;
}

function expectNoKeys(value: unknown, forbidden: readonly string[]): void {
  const keys = collectKeys(value);
  for (const key of forbidden) expect(keys.has(key), `unexpected persisted key "${key}"`).toBe(false);
}

describe("saved places", () => {
  it("adds, updates, removes and lists saved stations and places", () => {
    let data = emptySavedData();
    data = addSavedPlace(data, { kind: "station", stationCode: "CEN" }, 1000);
    data = addSavedPlace(data, { kind: "place", label: "  Emporium  ", stationCode: "E5", detail: "  Exit 2 " }, 2000);
    expect(data.places).toHaveLength(2);
    expect(data.places[0]).toMatchObject({
      kind: "place",
      label: "Emporium",
      stationCode: "E5",
      detail: "Exit 2",
      createdAt: 2000,
      updatedAt: 2000,
    });
    expect(data.places[1]).toMatchObject({ kind: "station", stationCode: "CEN", label: expect.any(String) });
    expect(data.places[1].label.length).toBeGreaterThan(0);

    const placeId = data.places[0].id;
    data = updateSavedPlace(data, placeId, { label: "Emquartier", detail: null }, 3000);
    expect(data.places[0]).toMatchObject({ label: "Emquartier", detail: null, createdAt: 2000, updatedAt: 3000 });

    data = removeSavedPlace(data, placeId);
    expect(data.places).toHaveLength(1);
    expect(data.places[0].stationCode).toBe("CEN");

    // Updating an unknown id is a harmless no-op.
    expect(updateSavedPlace(data, "missing", { label: "x" })).toEqual(data);
    expect(removeSavedPlace(data, "missing")).toEqual(data);
  });

  it("rejects invalid places (unknown stations, missing labels for free-form places)", () => {
    const data = emptySavedData();
    expect(addSavedPlace(data, { kind: "station", stationCode: "NOPE" })).toEqual(data);
    expect(addSavedPlace(data, { kind: "station", label: "Nowhere", stationCode: null })).toEqual(data);
    expect(addSavedPlace(data, { kind: "place", label: "   " })).toEqual(data);
    expect(addSavedPlace(data, { kind: "place", label: "Near unknown", stationCode: "ZZ99" })).toEqual(data);
  });

  it("dedupes by station code or normalised label and keeps timestamps", () => {
    let data = emptySavedData();
    data = addSavedPlace(data, { kind: "station", stationCode: "CEN", label: "Siam" }, 1000);
    data = addSavedPlace(data, { kind: "station", stationCode: "CEN", label: "Siam Central" }, 2000);
    expect(data.places).toHaveLength(1);
    expect(data.places[0]).toMatchObject({ label: "Siam Central", createdAt: 1000, updatedAt: 2000 });

    data = addSavedPlace(data, { kind: "place", label: "Emporium" }, 3000);
    data = addSavedPlace(data, { kind: "place", label: "  EMPORIUM  " }, 4000);
    expect(data.places.filter((p) => p.label.toLowerCase() === "emporium")).toHaveLength(1);

    // Updating a place so it collides with another merges the duplicate away.
    data = addSavedPlace(data, { kind: "place", label: "Other" }, 5000);
    const other = data.places.find((p) => p.label === "Other")!;
    data = updateSavedPlace(data, other.id, { label: "emporium" }, 6000);
    expect(data.places.filter((p) => p.label.toLowerCase() === "emporium")).toHaveLength(1);
    expect(data.places.find((p) => p.label.toLowerCase() === "emporium")!.id).toBe(other.id);
  });

  it("caps the list at MAX_SAVED_PLACES, keeping the newest", () => {
    let data = emptySavedData();
    for (let i = 0; i < MAX_SAVED_PLACES + 7; i++) {
      data = addSavedPlace(data, { kind: "place", label: `Place ${i}` }, 1000 + i);
    }
    expect(data.places).toHaveLength(MAX_SAVED_PLACES);
    expect(data.places[0].label).toBe(`Place ${MAX_SAVED_PLACES + 6}`);
    expect(data.places.some((p) => p.label === "Place 0")).toBe(false);
  });
});

describe("saved routes", () => {
  it("allows nullable origin/destination codes with labels", () => {
    let data = emptySavedData();
    data = addSavedRoute(
      data,
      { origin: endpoint("CEN", "Siam"), destination: endpoint(null, "Emporium"), label: "  Shopping  " },
      1000,
    );
    expect(data.routes).toHaveLength(1);
    expect(data.routes[0]).toMatchObject({
      origin: { code: "CEN", label: "Siam" },
      destination: { code: null, label: "Emporium" },
      label: "Shopping",
      createdAt: 1000,
      updatedAt: 1000,
    });

    const id = data.routes[0].id;
    data = updateSavedRoute(data, id, { label: "Mall trip", destination: endpoint("E5", "Phrom Phong") }, 2000);
    expect(data.routes[0]).toMatchObject({
      label: "Mall trip",
      destination: { code: "E5", label: "Phrom Phong" },
      createdAt: 1000,
      updatedAt: 2000,
    });

    data = removeSavedRoute(data, id);
    expect(data.routes).toEqual([]);
    expect(removeSavedRoute(data, "missing")).toEqual(data);
  });

  it("rejects endpoints with unknown codes or empty labels", () => {
    const data = emptySavedData();
    expect(addSavedRoute(data, { origin: endpoint("BAD", "Bad"), destination: endpoint("CEN", "Siam") })).toEqual(data);
    expect(addSavedRoute(data, { origin: endpoint(null, "  "), destination: endpoint("CEN", "Siam") })).toEqual(data);
    expect(addSavedRoute(data, { origin: { code: "CEN" } as never, destination: endpoint("CEN", "Siam") })).toEqual(data);
    expect(updateSavedRoute(data, "none", { label: "x" })).toEqual(data);
  });

  it("dedupes by endpoint pair, updates labels and caps at MAX_SAVED_ROUTES", () => {
    let data = emptySavedData();
    data = addSavedRoute(data, { origin: endpoint("CEN", "Siam"), destination: endpoint("E1", "Chit Lom") }, 1000);
    data = addSavedRoute(data, { origin: endpoint("CEN", "siam"), destination: endpoint("E1", "CHIT LOM"), label: "Work" }, 2000);
    expect(data.routes).toHaveLength(1);
    expect(data.routes[0]).toMatchObject({ label: "Work", createdAt: 1000, updatedAt: 2000 });

    for (let i = 0; i < MAX_SAVED_ROUTES + 5; i++) {
      data = addSavedRoute(
        data,
        { origin: endpoint("CEN", `Origin ${i}`), destination: endpoint("E1", `Destination ${i}`) },
        3000 + i,
      );
    }
    expect(data.routes).toHaveLength(MAX_SAVED_ROUTES);
    expect(data.routes[0].origin.label).toBe(`Origin ${MAX_SAVED_ROUTES + 4}`);
  });
});

describe("recent journeys", () => {
  it("records, dedupes, reorders, removes and clears", () => {
    let data = emptySavedData();
    data = recordRecentJourney(data, { origin: endpoint("CEN", "Siam"), destination: endpoint("E1", "Chit Lom") }, 1000);
    data = recordRecentJourney(data, { origin: endpoint("CEN", "Siam"), destination: endpoint("N8", "Mo Chit") }, 2000);
    expect(data.recents.map((r) => r.destination.label)).toEqual(["Mo Chit", "Chit Lom"]);

    data = recordRecentJourney(data, { origin: endpoint("CEN", "Siam"), destination: endpoint("E1", "Chit Lom") }, 3000);
    expect(data.recents).toHaveLength(2);
    expect(data.recents[0]).toMatchObject({ destination: { label: "Chit Lom" }, lastUsedAt: 3000 });

    data = removeRecentJourney(data, { origin: endpoint("CEN", "Siam"), destination: endpoint("E1", "Chit Lom") });
    expect(data.recents.map((r) => r.destination.label)).toEqual(["Mo Chit"]);

    expect(clearRecentJourneys(data).recents).toEqual([]);
    expect(recordRecentJourney(data, { origin: endpoint("BAD", "x"), destination: endpoint("CEN", "Siam") })).toEqual(data);
  });

  it("caps recent journeys at MAX_RECENT_JOURNEYS keeping the most recent", () => {
    let data = emptySavedData();
    for (let i = 0; i < MAX_RECENT_JOURNEYS + 8; i++) {
      data = recordRecentJourney(
        data,
        { origin: endpoint("CEN", `From ${i}`), destination: endpoint("E1", `To ${i}`) },
        1000 + i,
      );
    }
    expect(data.recents).toHaveLength(MAX_RECENT_JOURNEYS);
    expect(data.recents[0].origin.label).toBe(`From ${MAX_RECENT_JOURNEYS + 7}`);
    expect(data.recents[0].lastUsedAt).toBe(1000 + MAX_RECENT_JOURNEYS + 7);
  });
});

describe("home/work presets", () => {
  it("sets, updates and clears labels with optional station code", () => {
    let data = emptySavedData();
    data = setPreset(data, "home", { label: "  Baan ", stationCode: "N8" });
    expect(data.presets.home).toEqual({ label: "Baan", stationCode: "N8" });

    data = setPreset(data, "work", { label: "Office", stationCode: null });
    expect(data.presets.work).toEqual({ label: "Office", stationCode: null });

    // Invalid presets leave the existing data alone.
    expect(setPreset(data, "home", { label: "Bad", stationCode: "NOPE" })).toEqual(data);
    expect(setPreset(data, "home", { label: "  ", stationCode: null })).toEqual(data);

    data = clearPreset(data, "home");
    expect(data.presets.home).toBeNull();
    expect(data.presets.work).toEqual({ label: "Office", stationCode: null });
  });
});

describe("normalisation: no coordinates, live times or unknown fields", () => {
  it("strips raw coordinates and live arrival data on normalise/save/load/export", () => {
    const polluted = {
      places: [
        {
          id: "p1",
          kind: "place",
          label: "Emporium",
          stationCode: "E5",
          detail: "Exit 2",
          lat: 13.73,
          lon: 100.56,
          coords: { lat: 13.73, lon: 100.56 },
          arrivals: [{ minutes: 2 }],
          eta: 120,
        },
      ],
      routes: [
        {
          id: "r1",
          origin: { code: "CEN", label: "Siam", lat: 13.7, lon: 100.5 },
          destination: { code: "E5", label: "Phrom Phong", eta: 3 },
          eta: 900,
          live: true,
        },
      ],
      recents: [],
      presets: { home: { label: "Home", stationCode: "N8", lat: 1 }, work: null },
      lat: 13.75,
      extra: "drop me",
    };

    const normalized = normalizeSavedData(polluted, 5000);
    expectNoKeys(normalized, ["lat", "lon", "coords", "arrivals", "eta", "live", "extra"]);
    expect(normalized.places).toEqual([
      {
        id: "p1",
        kind: "place",
        stationCode: "E5",
        label: "Emporium",
        detail: "Exit 2",
        createdAt: 5000,
        updatedAt: 5000,
      },
    ]);
    expect(normalized.routes).toHaveLength(1);
    expect(normalized.routes[0].origin).toEqual({ code: "CEN", label: "Siam" });
    expect(normalized.routes[0].destination).toEqual({ code: "E5", label: "Phrom Phong" });
    expect(normalized.presets.home).toEqual({ label: "Home", stationCode: "N8" });

    const storage = new MemoryStorage();
    expect(saveSavedData(normalized, storage)).toEqual({ ok: true });
    const stored = loadSavedData(storage);
    expect(stored.status).toBe("ok");
    expectNoKeys(stored.value, ["lat", "lon", "coords", "arrivals", "eta", "live", "extra"]);
    expect(stored.value.places).toHaveLength(1);
  });

  it("drops malformed collections, duplicates, unknown stations and overloaded data", () => {
    const normalized = normalizeSavedData(
      {
        places: [
          null,
          "junk",
          { kind: "station", stationCode: "NOPE", label: "X" },
          { kind: "station", stationCode: "CEN", label: "Siam" },
          { kind: "station", stationCode: "CEN", label: "Duplicate" },
        ],
        routes: [
          { origin: { code: "CEN", label: "Siam" }, destination: { code: null, label: "" } },
          { origin: { code: "CEN", label: "Siam" }, destination: { code: "E1", label: "Chit Lom" } },
        ],
        recents: null,
        presets: "nope",
      },
      100,
    );
    expect(normalized.places).toHaveLength(1);
    expect(normalized.places[0].label).toBe("Siam");
    expect(normalized.routes).toHaveLength(1);
    expect(normalized.recents).toEqual([]);
    expect(normalized.presets).toEqual({ home: null, work: null });

    expect(normalizeSavedData(null)).toEqual(emptySavedData());
    expect(normalizeSavedData([])).toEqual(emptySavedData());
    expect(normalizeSavedData("garbage")).toEqual(emptySavedData());
  });
});

describe("saved storage: versioning, corruption and quota errors", () => {
  it("round-trips data through its namespaced V2 key", () => {
    const storage = new MemoryStorage();
    const data = addSavedPlace(emptySavedData(), { kind: "station", stationCode: "CEN" }, 100);
    expect(saveSavedData(data, storage)).toEqual({ ok: true });
    expect(storage.data.has(SAVED_STORAGE_KEY)).toBe(true);
    expect(SAVED_STORAGE_KEY).toBe("bts:v2:saved");
    expect(JSON.parse(storage.data.get(SAVED_STORAGE_KEY)!)).toMatchObject({ version: SAVED_VERSION });
    const loaded = loadSavedData(storage);
    expect(loaded.status).toBe("ok");
    expect(loaded.migrated).toBe(false);
    expect(loaded.value.places).toEqual(data.places);
    expect(clearSavedData(storage)).toBe(true);
    expect(loadSavedData(storage).status).toBe("missing");
  });

  it("migrates v1 envelopes: name -> label, at -> lastUsedAt, flat presets -> presets", () => {
    const storage = new MemoryStorage();
    const legacy = {
      places: [{ id: "p1", kind: "place", name: "Old Place", stationCode: "E5", createdAt: 10, updatedAt: 20 }],
      routes: [
        {
          id: "r1",
          origin: { code: "CEN", label: "Siam" },
          destination: { code: null, label: "Somewhere" },
          label: "Legacy",
          createdAt: 10,
          updatedAt: 10,
        },
      ],
      recents: [{ id: "rec1", origin: { code: "CEN", label: "Siam" }, destination: { code: "E1", label: "Chit Lom" }, at: 555 }],
      home: { name: "Baan", stationCode: "N8" },
      work: { label: "Office", stationCode: null },
    };
    storage.data.set(SAVED_STORAGE_KEY, JSON.stringify({ version: 1, data: legacy }));
    const loaded = loadSavedData(storage);
    expect(loaded.status).toBe("ok");
    expect(loaded.migrated).toBe(true);
    expect(loaded.value.places[0]).toMatchObject({ id: "p1", label: "Old Place", stationCode: "E5" });
    expect(loaded.value.recents[0]).toMatchObject({ lastUsedAt: 555, destination: { label: "Chit Lom" } });
    expect(loaded.value.presets).toEqual({
      home: { label: "Baan", stationCode: "N8" },
      work: { label: "Office", stationCode: null },
    });

    // migrateSavedV1 is also usable directly.
    expect(migrateSavedV1({ places: [{ name: "X" }] })).toMatchObject({ places: [{ label: "X" }] });
    expect(migrateSavedV1("junk")).toBe("junk");
  });

  it("returns empty data on corrupt storage and never throws", () => {
    const storage = new MemoryStorage();
    storage.data.set(SAVED_STORAGE_KEY, "{not json");
    const corrupt = loadSavedData(storage);
    expect(corrupt.status).toBe("corrupt");
    expect(corrupt.value).toEqual(emptySavedData());

    storage.data.set(SAVED_STORAGE_KEY, JSON.stringify({ version: 999, data: {} }));
    expect(loadSavedData(storage).status).toBe("unsupported-version");

    storage.getItemThrows = true;
    expect(loadSavedData(storage)).toMatchObject({ status: "unavailable", value: emptySavedData() });

    expect(loadSavedData(null)).toMatchObject({ status: "unavailable", value: emptySavedData() });
  });

  it("reports quota errors on save instead of throwing", () => {
    const storage = new MemoryStorage();
    storage.setItemError = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    expect(saveSavedData(emptySavedData(), storage)).toEqual({ ok: false, reason: "quota" });
  });
});

describe("export / import validation", () => {
  it("exports a versioned backup and imports it back after validation", () => {
    let data = emptySavedData();
    data = addSavedPlace(data, { id: "p1", kind: "station", stationCode: "CEN" }, 1000);
    data = addSavedRoute(data, { id: "r1", origin: endpoint("CEN", "Siam"), destination: endpoint("E1", "Chit Lom") }, 1000);
    data = recordRecentJourney(data, { origin: endpoint("CEN", "Siam"), destination: endpoint(null, "Home") }, 1500);
    data = setPreset(data, "home", { label: "Home", stationCode: "N8" });

    const exported = exportSaved(data, 9000);
    expect(exported.format).toBe(SAVED_EXPORT_FORMAT);
    expect(exported.version).toBe(SAVED_VERSION);
    expect(exported.exportedAt).toBe(9000);

    const raw = serializeSaved(data, 9000);
    const imported = parseSavedExport(raw, 9500);
    expect(imported).toEqual({ ok: true, data: normalizeSavedData(data, 9500) });
    if (imported.ok) {
      expect(imported.data.places).toHaveLength(1);
      expect(imported.data.routes).toHaveLength(1);
      expect(imported.data.recents).toHaveLength(1);
      expect(imported.data.presets.home).toEqual({ label: "Home", stationCode: "N8" });
    }
  });

  it("rejects invalid JSON, wrong format, future versions and wrong shapes", () => {
    expect(parseSavedExport("not json")).toEqual({ ok: false, error: "invalid json" });
    expect(parseSavedExport("")).toEqual({ ok: false, error: "invalid json" });
    expect(parseSavedExport(null)).toEqual({ ok: false, error: "invalid backup" });
    expect(parseSavedExport([])).toEqual({ ok: false, error: "invalid backup" });
    expect(parseSavedExport({ format: "other", version: 2, data: {} })).toEqual({ ok: false, error: "unsupported format" });
    expect(parseSavedExport({ format: SAVED_EXPORT_FORMAT, version: 99, data: {} })).toEqual({
      ok: false,
      error: "unsupported version",
    });
    expect(parseSavedExport({ format: SAVED_EXPORT_FORMAT, version: 0, data: {} })).toEqual({
      ok: false,
      error: "invalid version",
    });
    expect(parseSavedExport({ format: SAVED_EXPORT_FORMAT, version: 2, data: null })).toEqual({
      ok: false,
      error: "invalid data",
    });
    expect(parseSavedExport({ format: SAVED_EXPORT_FORMAT, version: 2, data: [] })).toEqual({
      ok: false,
      error: "invalid data",
    });
  });

  it("migrates v1 backup exports and sanitises junk entries and coordinates", () => {
    const legacyExport = {
      format: SAVED_EXPORT_FORMAT,
      version: 1,
      exportedAt: 100,
      data: {
        places: [
          { name: "Legacy", stationCode: "E5", lat: 13.7, lon: 100.5 },
          { kind: "station", stationCode: "NOPE", label: "Bad" },
          null,
        ],
        routes: [{ origin: { code: "CEN", label: "Siam", lat: 1 }, destination: { code: "E1", label: "Chit Lom" }, eta: 5 }],
        recents: [{ origin: { code: "CEN", label: "Siam" }, destination: { code: "E1", label: "Chit Lom" }, at: 123 }],
        home: { name: "Home", stationCode: "N8", arrivals: [] },
      },
    };
    const result = parseSavedExport(legacyExport, 5000);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.places).toHaveLength(1);
    expect(result.data.places[0]).toMatchObject({ label: "Legacy", stationCode: "E5" });
    expect(result.data.routes[0].origin).toEqual({ code: "CEN", label: "Siam" });
    expect(result.data.recents[0]).toMatchObject({ lastUsedAt: 123 });
    expect(result.data.presets.home).toEqual({ label: "Home", stationCode: "N8" });
    expectNoKeys(result.data, ["lat", "lon", "eta", "arrivals"]);
    // And the good fields really did survive the sanitising pass.
    expect(result.data.places[0].label).toBe("Legacy");
    expect(result.data.routes[0].destination).toEqual({ code: "E1", label: "Chit Lom" });
    expect(result.data.recents[0].lastUsedAt).toBe(123);
  });
});
