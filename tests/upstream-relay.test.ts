import { describe, expect, it } from "vitest";
import { UPSTREAM_ORIGIN, upstreamAuthHeaders, upstreamUrl } from "@/lib/upstream-relay";

describe("upstream endpoint", () => {
  it("defaults to the origin", () => {
    expect(upstreamUrl("/api/TTA/TrainTimeArrival?station=N1")).toBe(`${UPSTREAM_ORIGIN}/api/TTA/TrainTimeArrival?station=N1`);
    expect(upstreamUrl("/x", null)).toBe(`${UPSTREAM_ORIGIN}/x`);
    // An unset var arrives as ""; that must not turn into a relative fetch.
    expect(upstreamUrl("/x", { base: "  " })).toBe(`${UPSTREAM_ORIGIN}/x`);
  });

  it("joins a configured base without doubling the slash", () => {
    expect(upstreamUrl("/x", { base: "https://relay.example.com/" })).toBe("https://relay.example.com/x");
    expect(upstreamUrl("/x", { base: "https://relay.example.com" })).toBe("https://relay.example.com/x");
  });

  it("only sends the relay key to a relay", () => {
    expect(upstreamAuthHeaders()).toEqual({});
    expect(upstreamAuthHeaders({ base: "https://relay.example.com" })).toEqual({});
    expect(upstreamAuthHeaders({ base: "https://relay.example.com", key: "secret" })).toEqual({ "x-relay-key": "secret" });
  });
});
