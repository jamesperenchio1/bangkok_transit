import { describe, expect, it } from "vitest";
import { exitItems } from "@/components/StationFacts";
import { stationFactsOverlay, stationsByCode } from "@/data/stations";

describe("station exits", () => {
  it("collapses a run of generic exits into one range", () => {
    expect(exitItems(["Exit 1", "Exit 2", "Exit 3", "Exit 4"])).toEqual(["1–4"]);
    expect(exitItems(["Exit 1", "Exit 2"])).toEqual(["Exit 1", "Exit 2"]);
  });

  it("keeps real labels and numbers the operator actually uses", () => {
    expect(exitItems(["Exit 2A", "Exit 2B"])).toEqual(["Exit 2A", "Exit 2B"]);
    expect(exitItems(["Entrance A", "Entrance B"])).toEqual(["Entrance A", "Entrance B"]);
  });

  it("splits a run when a named exit interrupts it", () => {
    expect(exitItems(["Exit 1", "Exit 2", "Exit 3", "Ari Elevator", "Exit 4"])).toEqual([
      "1–3",
      "Ari Elevator",
      "Exit 4",
    ]);
  });

  it("does not renumber or invent exits", () => {
    expect(exitItems([])).toEqual([]);
    expect(exitItems(["Exit 3", "Exit 1", "Exit 2"])).toEqual(["Exit 3", "Exit 1", "Exit 2"]);
  });

  it("curated facts name real stations and never carry empty values", () => {
    for (const [code, facts] of Object.entries(stationFactsOverlay)) {
      expect(stationsByCode.has(code), `${code} is not a station code`).toBe(true);
      if (facts.exits) {
        expect(facts.exits.length).toBeGreaterThan(0);
        for (const exit of facts.exits) expect(exit.trim()).not.toBe("");
      }
    }
  });
});
