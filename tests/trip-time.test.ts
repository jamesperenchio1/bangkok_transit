import { describe, expect, it } from "vitest";
import { stationsByCode } from "@/data/stations";
import { getService, minutesUntilLast, serviceStatus, scheduledWaitMinutes } from "@/lib/service-hours";
import { tripTiming } from "@/lib/trip-time";
import type { PathResult } from "@/lib/transit-graph";

// 2026-01-15 12:00 Bangkok = 05:00Z.
const NOON = Date.UTC(2026, 0, 15, 5, 0);
// 2026-01-15 03:00 Bangkok = 2026-01-14T20:00Z.
const NIGHT = Date.UTC(2026, 0, 14, 20, 0);
// 2026-01-15 23:00 Bangkok = 16:00Z, one hour before the 00:05 last train.
const LATE = Date.UTC(2026, 0, 15, 16, 0);
// 2026-01-16 00:02 Bangkok = 2026-01-15T17:02Z, three minutes of service left.
const LAST_GASP = Date.UTC(2026, 0, 15, 17, 2);

function path(overrides: Partial<PathResult> = {}): PathResult {
  const start = stationsByCode.get("N15")!;
  const end = stationsByCode.get("CEN")!;
  return {
    legs: [
      { station: start, mode: "ride", line: "sukhumvit", service: "0", boardToward: end, isChange: false },
    ],
    stops: 8,
    changes: 0,
    walkMeters: 0,
    minutes: 20,
    ...overrides,
  };
}

describe("trip timing", () => {
  it("adds the scheduled half-headway when no live data is available", () => {
    const service = getService("sukhumvit")!;
    const expectedWait = Math.max(1, Math.round(service.offPeak / 2));
    expect(scheduledWaitMinutes("sukhumvit", NOON)).toBe(expectedWait);
    const timing = tripTiming(path(), null, NOON);
    expect(timing.waitMinutes).toBe(expectedWait);
    expect(timing.waitLive).toBe(false);
    expect(timing.minutes).toBe(20 + expectedWait);
  });

  it("uses a live arrival in the boarding direction when one is fresh", () => {
    const toward = stationsByCode.get("CEN")!;
    const arrivals = {
      station: { code: "N15", name_en: "", name_th: "", line_color: "" },
      platforms: [
        {
          platform: "1",
          line_color: "",
          line_id: "sukhumvit",
          direction: "CEN",
          direction_key: toward.code,
          trains: [{ train_no: "1", destination: "CEN", destination_key: toward.code, eta_minutes: 2, status: "running" }],
        },
      ],
      service_active: true,
      near_end_of_service: false,
      next_service: null,
      server_time: new Date(NOON).toISOString(),
      timestamp: new Date(NOON).toISOString(),
    } as never;
    const timing = tripTiming(path(), arrivals, NOON);
    expect(timing.waitLive).toBe(true);
    expect(timing.waitMinutes).toBe(2);
    expect(timing.minutes).toBe(22);
  });

  it("reports service outside the timetable at 3am and running service at noon", () => {
    const service = getService("sukhumvit")!;
    // 03:00 is after the 00:05 last train and before the 05:15 first, which is
    // the start of today's service - "not started", not "ended" (that would be
    // true only between the last train and midnight).
    expect(serviceStatus("sukhumvit", NIGHT)).toBe("notStarted");
    expect(serviceStatus("sukhumvit", NOON)).toBe("running");
    expect(tripTiming(path(), null, NIGHT).service).toBe("notStarted");
    expect(tripTiming(path(), null, NIGHT).firstTrain).toBe(service.first);
  });

  it("counts the minutes left before the last train, across midnight", () => {
    // Sukhumvit runs 05:15-00:05, so noon is 725 minutes from the last train.
    expect(minutesUntilLast("sukhumvit", NOON)).toBe(725);
    expect(minutesUntilLast("sukhumvit", LATE)).toBe(65);
    // Before the first train the last one is behind us, not a full day ahead.
    expect(minutesUntilLast("sukhumvit", NIGHT)).toBeLessThan(0);
    expect(minutesUntilLast(null, NOON)).toBeNull();
  });

  it("warns when the wait would outlast the last train", () => {
    expect(tripTiming(path(), null, NOON).lastTrainRisk).toBe(false);
    expect(tripTiming(path(), null, NOON).lastTrain).toBe("00:05");
    // 00:02: three minutes of service, a four-minute wait - the rider misses it.
    const risk = tripTiming(path(), null, LAST_GASP);
    expect(risk.service).toBe("running");
    expect(risk.waitMinutes).toBe(4);
    expect(risk.lastTrainRisk).toBe(true);
  });
});

describe("door to door", () => {
  const station = (code: string) => stationsByCode.get(code)!;
  // 23:40 Bangkok: BTS runs until 00:05, the MRT Blue Line until 23:47.
  const nearlyMidnight = Date.UTC(2026, 0, 15, 16, 40);
  const transfer: PathResult = {
    legs: [
      { station: station("N8"), mode: "start", line: null, service: null, boardToward: station("CEN"), isChange: false, atMinutes: 0 },
      { station: station("N5"), mode: "ride", line: "sukhumvit", service: "sukhumvit:0", isChange: false, atMinutes: 6, boardToward: station("CEN") },
      { station: station("CEN"), mode: "ride", line: "blue", service: "blue:0", isChange: false, atMinutes: 12 },
    ],
    stops: 2,
    changes: 1,
    walkMeters: 0,
    minutes: 12,
  };

  it("counts both walks in one total", () => {
    const timing = tripTiming(transfer, null, NOON, { accessMinutes: 10.9, egressMinutes: 27.2 });
    expect(timing.totalMinutes).toBe(Math.round(10.9 + timing.waitMinutes! + 12 + 27.2));
  });

  it("does not call a line closed when it opens before the rider gets there", () => {
    // 05:25 Bangkok: the Blue Line opens 05:30, the rider reaches it 12 minutes on.
    const early = Date.UTC(2026, 0, 14, 22, 25);
    expect(tripTiming(transfer, null, early).warnings.map((w) => w.line)).not.toContain("blue");
  });

  it("warns about a later line that shuts before the rider reaches it", () => {
    const timing = tripTiming(transfer, null, nearlyMidnight);
    expect(timing.warnings.map((w) => [w.line, w.kind])).toEqual([["blue", "lastTrain"]]);
  });
});
