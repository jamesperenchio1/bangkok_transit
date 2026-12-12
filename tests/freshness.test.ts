import { describe, expect, test } from "vitest";
import { PAUSED_AFTER_MS, FRESH_FOR_MS, freshFor, isFresh } from "@/lib/bts";

/**
 * The freshness window is derived from the poller's published cadence, not a
 * fixed 90 s. The poller refreshes each station about every three minutes
 * (every call goes through the Thai relay), so a fixed rule would paint every
 * card and every station page "last known" between polls while nothing was
 * wrong. One poll interval plus a minute of slack is the honest threshold.
 */
describe("freshness follows the poller's cadence", () => {
  test("no poll report keeps the strict in-service window", () => {
    expect(freshFor(null)).toBe(FRESH_FOR_MS);
    expect(freshFor(undefined)).toBe(FRESH_FOR_MS);
    expect(freshFor({})).toBe(FRESH_FOR_MS);
  });

  test("a fast cadence never tightens it below 90 s", () => {
    expect(freshFor({ everyMs: 10_000 })).toBe(FRESH_FOR_MS);
    expect(freshFor({ everyMs: 0 })).toBe(FRESH_FOR_MS);
  });

  test("the published cadence relaxes the window by one interval plus a minute", () => {
    // The poller refreshes each station about every three minutes: holding a
    // 90 s rule would flag a healthy feed as stale between polls.
    expect(freshFor({ everyMs: 180_000 })).toBe(4 * 60_000);
    expect(freshFor({ everyMs: 60_000 })).toBe(2 * 60_000);
  });

  test("never relaxes past the point where countdowns stop", () => {
    expect(freshFor({ everyMs: 60 * 60_000 })).toBe(PAUSED_AFTER_MS);
    expect(freshFor({ everyMs: 6 * 60 * 60_000 })).toBe(PAUSED_AFTER_MS);
  });

  test("isFresh takes the same report", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString().replace("Z", "");
    expect(isFresh(fiveMinAgo)).toBe(false);
    expect(isFresh(fiveMinAgo, Date.now(), { everyMs: 5 * 60_000 })).toBe(true);
    expect(isFresh(fiveMinAgo, Date.now(), { everyMs: 180_000 })).toBe(false);
  });
});
