import { describe, expect, it } from "vitest";
import { buildRouteAlternatives } from "@/lib/itinerary";

const NOW = new Date("2026-12-16T03:00:00Z"); // 10:00 Bangkok

describe("route alternatives", () => {
  it("returns nothing for the same or unknown station", () => {
    expect(buildRouteAlternatives("N8", "N8", { now: NOW })).toEqual([]);
    expect(buildRouteAlternatives("N8", "NOPE", { now: NOW })).toEqual([]);
  });

  it("always has a fastest option and never repeats identical legs", () => {
    const options = buildRouteAlternatives("N8", "CEN", { now: NOW });
    expect(options.length).toBeGreaterThan(0);
    expect(options[0].labels).toContain("fastest");
    const signatures = options.map((o) => o.path.legs.map((l) => `${l.mode}:${l.line}:${l.station.code}`).join("|"));
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it("only keeps an alternative that wins a dimension by a material margin", () => {
    for (const [from, to] of [["N8", "CEN"], ["N8", "BL22"], ["W1", "E1"], ["BL38", "BL07"], ["A01", "A07"]]) {
      const options = buildRouteAlternatives(from, to, { now: NOW });
      const fastest = options[0];
      for (const option of options.slice(1)) {
        const material =
          option.path.changes < fastest.path.changes ||
          fastest.path.walkMeters - option.path.walkMeters >= 150;
        expect(material, `${from}->${to} duplicate choice`).toBe(true);
      }
      for (const option of options) {
        expect(option.extraMinutes).toBeGreaterThanOrEqual(0);
        expect(option.minutes).toBeGreaterThan(0);
      }
    }
  });
});
