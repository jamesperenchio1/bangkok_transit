import { describe, expect, it } from "vitest";
import { MAX_RECENTS, parseRecentEntries, sanitizeRecentEntries } from "@/components/StationSearch";

const localPlace = {
  id: "local:osm-way-25505429",
  name: "Emporium",
  detail: "Near E5",
  kind: "Shopping mall",
  lat: 13.7300757,
  lon: 100.5688421,
};

const googlePlace = {
  id: "places/google-only",
  name: "Google Only Place",
  detail: "123 Bangkok",
  kind: "Shopping mall",
  lat: 13.746,
  lon: 100.534,
};

describe("search recents storage", () => {
  it("ignores malformed and non-array JSON without throwing", () => {
    expect(parseRecentEntries(null)).toEqual([]);
    expect(parseRecentEntries("")).toEqual([]);
    expect(parseRecentEntries("not json")).toEqual([]);
    expect(parseRecentEntries("{}")).toEqual([]);
    expect(parseRecentEntries("null")).toEqual([]);
    expect(parseRecentEntries("42")).toEqual([]);
    expect(parseRecentEntries('"hello"')).toEqual([]);
  });

  it("never persists Google Places results, even if legacy data holds one", () => {
    expect(sanitizeRecentEntries([{ kind: "place", place: googlePlace }])).toEqual([]);
    expect(
      parseRecentEntries(JSON.stringify([{ kind: "place", place: googlePlace }, { kind: "station", code: "CEN" }])),
    ).toEqual([{ kind: "station", code: "CEN" }]);
  });

  it("keeps valid stations and bundled local places, drops junk, dedupes and caps", () => {
    const rows = [
      null,
      "garbage",
      7,
      { kind: "station", code: "NOT_A_STATION" },
      { kind: "place", place: { ...localPlace, lat: "north" } },
      { kind: "station", code: "CEN" },
      { kind: "place", place: localPlace },
      { kind: "station", code: "CEN" },
      ...Array.from({ length: 10 }, () => ({ kind: "station", code: "CEN" })),
      { kind: "station", code: "W1" },
      { kind: "station", code: "E1" },
      { kind: "station", code: "N8" },
      { kind: "station", code: "S2" },
    ];
    const sanitized = sanitizeRecentEntries(rows);
    expect(sanitized).toHaveLength(MAX_RECENTS);
    expect(sanitized.slice(0, 2)).toEqual([
      { kind: "station", code: "CEN" },
      { kind: "place", place: localPlace },
    ]);
    expect(sanitized.every((e) => e.kind === "station" || e.place.id.startsWith("local:"))).toBe(true);
  });
});
