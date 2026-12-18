import { describe, expect, it } from "vitest";
import fares from "@/data/fares.json";
import rules from "@/data/fare-rules.json";
import { stations } from "@/data/stations";
import type { FareData } from "@/lib/fares";
import { goSteps, locate } from "@/lib/go-steps";
import { routeOptions } from "@/lib/itinerary";
import { findPath } from "@/lib/transit-graph";

const data = { ...fares, rules: (rules as { rules?: unknown }).rules ?? rules } as unknown as FareData;
const NOON = Date.UTC(2026, 0, 15, 5, 0);

describe("route options", () => {
  it("leads with the router's own answer and offers only real differences", { timeout: 30_000 }, () => {
    // Across the network, so every trade-off shows up somewhere.
    const codes = stations.filter((_, i) => i % 9 === 0).map((s) => s.code);
    let offered = 0;
    for (const from of codes) {
      for (const to of codes) {
        if (from === to) continue;
        const options = routeOptions(from, to, { fares: data, now: NOON });
        if (!options.length) continue;
        const [first, ...rest] = options;
        expect(first.path).toEqual(findPath(from, to));
        expect(options.length).toBeLessThanOrEqual(5);
        for (const other of rest) {
          offered++;
          if (other.labels.includes("cheapest")) expect(other.fare!).toBeLessThanOrEqual(first.fare! - 5);
          if (other.labels.includes("fewestChanges")) expect(other.path.changes).toBeLessThan(first.path.changes);
        }
      }
    }
    expect(offered).toBeGreaterThan(0);
  });
});

describe("go steps", () => {
  const path = findPath("N8", "BL22")!;
  const steps = goSteps(path);

  it("groups every stop on one train into one instruction", () => {
    expect(steps.filter((s) => s.kind === "ride").length).toBe(path.changes + 1);
  });

  it("counts stops down from the rider's position and moves on at the last one", () => {
    const ride = steps.findIndex((s) => s.kind === "ride");
    const step = steps[ride];
    if (step.kind !== "ride") throw new Error("expected a ride");
    const count = step.stations.length - 1;
    expect(locate(steps, ride, step.stations[0])).toEqual({ step: ride, stopsLeft: count });
    const end = locate(steps, ride, step.stations[count]);
    expect(end).toEqual({ step: Math.min(ride + 1, steps.length - 1), stopsLeft: 0 });
  });

  it("never goes backwards on a poor fix", () => {
    expect(locate(steps, steps.length - 1, path.legs[0].station).step).toBe(steps.length - 1);
  });
});
