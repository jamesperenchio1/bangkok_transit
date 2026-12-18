import { describe, expect, it } from "vitest";
import { feedVersionRegression, grossHopShift, uniformHopRegression } from "../scripts/gtfs-guards";

const hops = (values: Record<string, number>) => ({ lines: { blue: { dwell: 0.5, hops: values } } });

describe("GTFS refresh guards", () => {
  it("flags a measured line collapsing to uniform placeholder hops, but not an unchanged uniform line", () => {
    const varied = hops({ a: 1, b: 2, c: 4, d: 3 });
    const flat = hops({ a: 2, b: 2, c: 2, d: 2 });
    expect(uniformHopRegression(varied, flat)).toContain("blue: hops collapsed");
    expect(uniformHopRegression(flat, flat)).toBeNull();
    // A single-hop or two-hop line has too few samples to call uniform.
    expect(uniformHopRegression(hops({ a: 1, b: 2 }), hops({ a: 2, b: 2 }))).toBeNull();
  });

  it("flags wholesale >50% shifts but allows normal rounding changes", () => {
    const previous = hops({ a: 1, b: 2, c: 4, d: 2, e: 2, f: 3 });
    expect(grossHopShift(previous, hops({ a: 1.5, b: 2.5, c: 4.2, d: 2.1, e: 2.2, f: 3.1 }))).toBeNull();
    expect(grossHopShift(previous, hops({ a: 3, b: 4, c: 6, d: 4, e: 4, f: 5 }))).toContain(
      "blue: 5/6 measured hops moved by more than 50%",
    );
  });

  it("flags an older feed version only when both are date-like", () => {
    expect(feedVersionRegression("20261125", "20261217")).toBeNull();
    expect(feedVersionRegression("20261217", "20261125")).toContain("went backwards");
    expect(feedVersionRegression("unknown", "20261125")).toBeNull();
    expect(feedVersionRegression("20261217", "20261217")).toBeNull();
  });
});
