import { describe, expect, it } from "vitest";
import {
  ACTIVE_INTERVAL_MS,
  alertFor,
  BATCH,
  failureReason,
  initialHealth,
  isQuietHours,
  MAX_BACKOFF_MS,
  MAX_INCIDENTS,
  msUntilQuietEnd,
  nextHealth,
  nextIntervalMs,
  PROBE,
  QUIET_END_MIN,
  batchSize,
  stalest,
  stationRefreshMs,
  type Health,
} from "../src/schedule";
import { arrivalsFor } from "./helpers";
import type { PollReport } from "../../../lib/arrivals-document";

// 2026-10-15 at the given Bangkok (UTC+7) wall-clock time.
const bangkok = (hh: number, mm = 0) => Date.UTC(2026, 9, 15, hh - 7, mm);

describe("quiet hours", () => {
  it("is quiet only between 01:15 and 04:45 Bangkok time", () => {
    expect(isQuietHours(bangkok(1, 14))).toBe(false);
    expect(isQuietHours(bangkok(1, 15))).toBe(true);
    expect(isQuietHours(bangkok(4, 44))).toBe(true);
    expect(isQuietHours(bangkok(4, 45))).toBe(false);
    expect(isQuietHours(bangkok(18))).toBe(false);
  });

  it("waits until polling resumes, to the second", () => {
    const from = bangkok(2) + 30_000;
    expect(msUntilQuietEnd(from)).toBe((QUIET_END_MIN - 120) * 60_000 - 30_000);
    expect(msUntilQuietEnd(bangkok(1, 15))).toBe((QUIET_END_MIN - 75) * 60_000);
  });
});

describe("nextIntervalMs", () => {
  const healthy = initialHealth(0);
  const failing = (failedCycles: number): Health => ({ ...healthy, failedCycles });

  it("polls on the slow daytime cadence, and sleeps to the first train at night", () => {
    expect(nextIntervalMs(bangkok(9), healthy)).toBe(ACTIVE_INTERVAL_MS);
    // 45 s per half-network keeps every station under 90 s while staying
    // well inside the relay's 120 requests/min.
    expect(ACTIVE_INTERVAL_MS).toBeGreaterThanOrEqual(45_000);
    // Nothing is running between 01:15 and 04:45, so there is nothing to ask:
    // one alarm, hours away, at the moment the service resumes.
    expect(nextIntervalMs(bangkok(3), healthy)).toBe(msUntilQuietEnd(bangkok(3)));
    expect(nextIntervalMs(bangkok(3), healthy)).toBeGreaterThan(60 * 60_000);
  });

  it("backs off exponentially once the upstream is down, up to a cap", () => {
    expect(nextIntervalMs(bangkok(9), failing(1))).toBe(ACTIVE_INTERVAL_MS);
    expect(nextIntervalMs(bangkok(9), failing(2))).toBe(20_000);
    expect(nextIntervalMs(bangkok(9), failing(3))).toBe(40_000);
    expect(nextIntervalMs(bangkok(9), failing(30))).toBe(MAX_BACKOFF_MS);
  });

  it("does not probe overnight either: the trains are parked", () => {
    expect(nextIntervalMs(bangkok(3), failing(2))).toBe(msUntilQuietEnd(bangkok(3)));
    expect(nextIntervalMs(bangkok(3), failing(30))).toBe(msUntilQuietEnd(bangkok(3)));
  });
});

describe("stationRefreshMs", () => {
  it("multiplies the alarm interval by the alarms a full sweep takes", () => {
    expect(stationRefreshMs(90_000, 60)).toBe(180_000);
    expect(stationRefreshMs(90_000, BATCH)).toBe(90_000);
    expect(stationRefreshMs(90_000, 0)).toBe(90_000);
  });
});

describe("stalest", () => {
  it("picks never-read stations first, then the oldest readings", () => {
    const now = Date.now();
    const held = { A: arrivalsFor("A", now - 1_000), B: arrivalsFor("B", now - 60_000) };
    expect(stalest(["A", "B", "C"], held, now, 2)).toEqual(["C", "B"]);
  });
});

describe("failureReason", () => {
  const live = new AbortController().signal;
  it("classifies errors for the poll report", () => {
    expect(failureReason(new Error("upstream 503 for N8"), live)).toBe("503");
    expect(failureReason(new Error("upstream returned malformed arrivals for N8"), live)).toBe("malformed");
    expect(failureReason(new DOMException("t", "TimeoutError"), live)).toBe("timeout");
    expect(failureReason("weird", live)).toBe("error");
    expect(failureReason(new Error("x"), AbortSignal.abort())).toBe("deadline");
  });
});

describe("alertFor", () => {
  const t0 = Date.UTC(2026, 9, 15, 12);
  const at = (s: number) => t0 + s * 1000;
  const report = (overrides: Partial<PollReport> = {}): PollReport => ({
    at: new Date(at(10)).toISOString(),
    ms: 900,
    polled: 31,
    ok: 0,
    failed: { A01: "timeout" },
    ...overrides,
  });

  it("says nothing while healthy or merely degraded", () => {
    const ok = nextHealth(initialHealth(t0), 31, 31, at(10));
    expect(alertFor(ok, nextHealth(ok, 31, 31, at(20)), report({ ok: 31, failed: {} }), at(20))).toBeNull();
    // One failed cycle is not an outage yet; the backoff probes it.
    expect(alertFor(ok, nextHealth(ok, 31, 0, at(20)), report(), at(20))).toBeNull();
  });

  it("speaks once when the outage is declared, once when it ends", () => {
    const h = nextHealth(initialHealth(t0), 31, 31, at(0));
    const degraded = nextHealth(h, 31, 0, at(5));
    const down = nextHealth(degraded, 3, 0, at(10));
    const message = alertFor(degraded, down, report(), at(10));
    expect(message).toContain("down since 12:00 UTC");
    expect(message).toContain("0/31");
    // Silence for the rest of the outage...
    const still = nextHealth(down, 3, 0, at(60));
    expect(alertFor(down, still, report(), at(60))).toBeNull();
    // ...and one line when it recovers, with how long it was out.
    const back = nextHealth(still, 3, 3, at(360));
    expect(alertFor(still, back, report({ ok: 3, failed: {} }), at(360))).toBe("BTS live times are back after 6 min. https://bangkok-transit.com");
  });

  it("names a refused relay on the first cycle, because the fix is different", () => {
    const h = initialHealth(t0);
    const message = alertFor(h, nextHealth(h, 31, 0, at(10)), report({ failed: { A01: "403", A02: "403" } }), at(10));
    expect(message).toContain("relay refused (403)");
    expect(message).toContain("RELAY_KEY");
    // Once said, not again while the same refusal continues.
    const next = nextHealth(h, 31, 0, at(10));
    expect(alertFor(next, nextHealth(next, 31, 0, at(20)), report({ failed: { A01: "401" } }), at(20))).toBeNull();
  });

  it("does not mistake a mixed failure for a refused relay", () => {
    const h = initialHealth(t0);
    const message = alertFor(h, nextHealth(h, 31, 0, at(10)), report({ failed: { A01: "403", A02: "timeout" } }), at(10));
    expect(message).toBeNull();
  });
});

describe("nextHealth", () => {
  const t0 = Date.UTC(2026, 9, 15, 12);
  const at = (s: number) => t0 + s * 1000;

  it("is ok when everything answers and degraded when some don't", () => {
    const h = nextHealth(initialHealth(t0), 31, 31, at(10));
    expect(h.status).toMatchObject({ state: "ok", lastSuccessAt: new Date(at(10)).toISOString() });
    expect(nextHealth(h, 31, 20, at(20)).status.state).toBe("degraded");
  });

  it("declares an outage after two failed cycles, dated from the first", () => {
    let h = nextHealth(initialHealth(t0), 31, 31, at(0));
    h = nextHealth(h, 31, 0, at(10));
    expect(h.status.state).toBe("degraded");
    expect(batchSize(h)).toBe(BATCH);
    h = nextHealth(h, 31, 0, at(20));
    expect(h.status.state).toBe("down");
    expect(h.status.since).toBe(new Date(at(10)).toISOString());
    expect(h.status.incidents).toEqual([{ start: new Date(at(10)).toISOString(), end: null }]);
    expect(batchSize(h)).toBe(PROBE);

    const still = nextHealth(h, 3, 0, at(60));
    expect(still.status).toEqual(h.status);
    expect(still.failedCycles).toBe(3);

    const back = nextHealth(still, 3, 3, at(120));
    expect(back.status.state).toBe("ok");
    expect(back.failedCycles).toBe(0);
    expect(back.status.incidents[0]).toEqual({ start: new Date(at(10)).toISOString(), end: new Date(at(120)).toISOString() });
  });

  it("ignores a cycle that tried nothing", () => {
    const h = initialHealth(t0);
    expect(nextHealth(h, 0, 0, at(1))).toBe(h);
  });

  it("keeps a bounded outage history", () => {
    let h = initialHealth(t0);
    for (let i = 0; i < MAX_INCIDENTS + 5; i++) {
      h = nextHealth(h, 3, 0, at(i * 100));
      h = nextHealth(h, 3, 0, at(i * 100 + 10));
      h = nextHealth(h, 3, 3, at(i * 100 + 50));
    }
    expect(h.status.incidents).toHaveLength(MAX_INCIDENTS);
    expect(h.status.incidents.every((i) => i.end !== null)).toBe(true);
  });
});
