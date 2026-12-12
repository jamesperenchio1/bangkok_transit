import { describe, expect, test } from "vitest";
import { PAUSED_AFTER_MS, FRESH_FOR_MS, freshFor, isFresh } from "@/lib/bts";

/**
 * The freshness window is derived from the poller's published cadence, not a
 * fixed 90 s: overnight the poller polls every five minutes by design, and a
 * fixed rule turned every card and every station page amber ("last known")
 * for most of the night while nothing was wrong. Since the upstream moved
 * behind a relay the in-service cadence is minutes too, so the same rule
 * applies all day.
 */
describe("freshness follows the poller's cadence", () => {
  test("no poll report keeps the strict in-service window", () => {
    expect(freshFor(null)).toBe(FRESH_FOR_MS);
    expect(freshFor(undefined)).toBe(FRESH_FOR_MS);
  });

  test("an active poller is still held to 90 s", () => {
    expect(freshFor({ quiet: false, everyMs: 10_000 })).toBe(FRESH_FOR_MS);
  });

  test("a slower in-service cadence relaxes the window the same way", () => {
    // The poller now refreshes each station about every three minutes (the
    // Thai relay is the only egress, so the cadence was cut hard): holding a
    // 90 s rule would paint every card "last known" between polls.
    expect(freshFor({ quiet: false, everyMs: 180_000 })).toBe(4 * 60_000);
  });

  test("quiet hours relax the window to one interval plus a minute", () => {
    expect(freshFor({ quiet: true, everyMs: 5 * 60_000 })).toBe(6 * 60_000);
    expect(freshFor({ quiet: true, everyMs: 60_000 })).toBe(2 * 60_000);
  });

  test("a quiet report without a cadence assumes the overnight five minutes", () => {
    expect(freshFor({ quiet: true })).toBe(6 * 60_000);
    expect(freshFor({ quiet: true, everyMs: 0 })).toBe(6 * 60_000);
  });

  test("never relaxes past the point where countdowns stop", () => {
    expect(freshFor({ quiet: true, everyMs: 60 * 60_000 })).toBe(PAUSED_AFTER_MS);
    expect(freshFor({ quiet: false, everyMs: 6 * 60 * 60_000 })).toBe(PAUSED_AFTER_MS);
  });

  test("isFresh takes the same report", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60_000).toISOString().replace("Z", "");
    expect(isFresh(fiveMinAgo)).toBe(false);
    expect(isFresh(fiveMinAgo, Date.now(), { quiet: true, everyMs: 5 * 60_000 })).toBe(true);
    // In-service too: the published cadence is the threshold, wherever it is
    // slow, because a feed polled every five minutes is not late after five.
    expect(isFresh(fiveMinAgo, Date.now(), { quiet: false, everyMs: 5 * 60_000 })).toBe(true);
    expect(isFresh(fiveMinAgo, Date.now(), { quiet: false, everyMs: 180_000 })).toBe(false);
  });
});
