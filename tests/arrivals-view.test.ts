import { describe, expect, it } from "vitest";
import { arrivalView, stationServicePhase, TRUST_LIVE_WITHIN_MIN } from "@/lib/arrivals-view";
import type { Arrivals } from "@/lib/bts";
import type { LineKey } from "@/data/stations";

// 2026-01-15 12:00 Bangkok = 05:00Z.
const NOON = Date.UTC(2026, 0, 15, 5, 0);
// 2026-01-15 03:00 Bangkok = 2026-01-14T20:00Z.
const NIGHT = Date.UTC(2026, 0, 14, 20, 0);

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * A reading shaped like the real one at 03:20: upstream insists service is
 * active and returns the first trains of the next service day, an hour or
 * two out. This is the exact case that put "100 min 5:01 AM" on the card while
 * the page above it said "First train 05:15".
 */
function nightArrivals(overrides: Partial<Arrivals> = {}): Arrivals {
  return {
    station: { code: "N23", name_en: "Yaek Kor Por Aor", name_th: "", line_color: "" },
    platforms: [
      {
        platform: "1",
        line_color: "#76b729",
        line_id: 1,
        direction: "เคหะฯ | Kheha",
        direction_key: "E23",
        trains: [
          { train_no: "1", destination: "เคหะฯ | Kheha", destination_key: "E23", eta_precise: 121, status: "running" },
          { train_no: "2", destination: "เคหะฯ | Kheha", destination_key: "E23", eta_precise: 172, status: "running" },
          { train_no: "3", destination: "เคหะฯ | Kheha", destination_key: "E23", eta_precise: 200, status: "running" },
        ],
      },
      {
        platform: "2",
        line_color: "#76b729",
        line_id: 1,
        direction: "คูคต | Khu Khot",
        direction_key: "N24",
        trains: [
          { train_no: "4", destination: "คูคต | Khu Khot", destination_key: "N24", eta_precise: 158, status: "running" },
          { train_no: "5", destination: "คูคต | Khu Khot", destination_key: "N24", eta_precise: 188, status: "running" },
        ],
      },
    ],
    service_active: true,
    near_end_of_service: false,
    next_service: "",
    server_time: iso(NIGHT),
    timestamp: iso(NIGHT),
    ...overrides,
  };
}

function input(overrides: Partial<Parameters<typeof arrivalView>[0]> = {}) {
  return {
    data: nightArrivals(),
    lines: ["sukhumvit"] as (LineKey | null | undefined)[],
    now: NIGHT,
    lang: "en" as const,
    count: 3,
    settled: true,
    offline: false,
    upstreamDown: false,
    live: true,
    ...overrides,
  };
}

describe("arrival view", () => {
  it("replaces next-day countdowns with the service-hours message at 3am", () => {
    const view = arrivalView(input());
    expect(view.kind).toBe("outsideService");
    if (view.kind !== "outsideService") throw new Error("unreachable");
    // After midnight and before the first train, it has not started yet -
    // "ended for today" is only true before midnight.
    expect(view.status).toBe("notStarted");
    // The first train is the one the reading itself shows, not the timetable's
    // terminus departure (05:15), so the message cannot contradict the row.
    expect(view.first).toBe("5:01 AM");
    expect(view.directions.map((d) => d.firstClock)).toEqual(["5:01 AM", "5:38 AM"]);
  });

  it("keeps live countdowns during service hours", () => {
    const view = arrivalView(
      input({
        now: NOON,
        data: nightArrivals({
          timestamp: iso(NOON),
          server_time: iso(NOON),
          platforms: [
            {
              platform: "1",
              line_color: "",
              line_id: 1,
              direction: "เคหะฯ | Kheha",
              direction_key: "E23",
              trains: [
                { train_no: "1", destination: "", destination_key: "E23", eta_minutes: 2, status: "running" },
                { train_no: "2", destination: "", destination_key: "E23", eta_minutes: 9, status: "running" },
              ],
            },
          ],
        }),
      }),
    );
    expect(view.kind).toBe("arrivals");
    if (view.kind !== "arrivals") throw new Error("unreachable");
    expect(view.platforms[0].trains.map((t) => t.left)).toEqual([2, 9]);
  });

  it("trusts a train due within the horizon even when the timetable says it is off", () => {
    // Late-running service and the timetable disagreeing is not a reason to
    // hide a train that really is two minutes away (also keeps the e2e
    // fixtures, which create 2-4 minute trains, working at any CI hour).
    const view = arrivalView(
      input({
        data: nightArrivals({
          platforms: [
            {
              platform: "1",
              line_color: "",
              line_id: 1,
              direction: "เคหะฯ | Kheha",
              direction_key: "E23",
              trains: [{ train_no: "1", destination: "", destination_key: "E23", eta_minutes: 3, status: "running" }],
            },
          ],
        }),
      }),
    );
    expect(view.kind).toBe("arrivals");
  });

  it("says so when upstream reports no service, without doubling the tilde", () => {
    const view = arrivalView(
      input({
        data: nightArrivals({ service_active: false, next_service: "~05:30", platforms: [] }),
      }),
    );
    expect(view).toMatchObject({ kind: "notRunning", next: "05:30" });
  });

  it("reports pending states while there is no reading", () => {
    expect(arrivalView(input({ data: null, settled: false }))).toEqual({ kind: "pending", reason: "checking" });
    expect(arrivalView(input({ data: null, offline: true }))).toEqual({ kind: "pending", reason: "offline" });
    expect(arrivalView(input({ data: null, upstreamDown: true }))).toEqual({ kind: "pending", reason: "down" });
    expect(arrivalView(input({ data: null }))).toEqual({ kind: "pending", reason: "unavailable" });
  });

  it("collapses one carried-over age but marks mixed ones", () => {
    const shared = iso(NIGHT - 30 * 60_000);
    const uniform = arrivalView(
      input({
        now: NOON,
        data: nightArrivals({
          timestamp: iso(NOON),
          platforms: nightArrivals().platforms.map((p) => ({ ...p, carried_from: shared })),
        }),
      }),
    );
    expect(uniform).toMatchObject({ kind: "arrivals", carriedFrom: shared, mixedCarriedFrom: false });

    const mixed = arrivalView(
      input({
        now: NOON,
        data: nightArrivals({
          timestamp: iso(NOON),
          platforms: [
            { ...nightArrivals().platforms[0], carried_from: shared },
            { ...nightArrivals().platforms[1], carried_from: iso(NIGHT - 10 * 60_000) },
          ],
        }),
      }),
    );
    expect(mixed).toMatchObject({ kind: "arrivals", carriedFrom: null, mixedCarriedFrom: true });
  });

  it("stops counting down an old reading instead of calling the feed unavailable", () => {
    const stale = iso(NOON - 61 * 60_000);
    const view = arrivalView(
      input({ now: NOON, data: nightArrivals({ timestamp: stale, server_time: stale }) }),
    );
    expect(view).toMatchObject({ kind: "paused", since: stale, updatedAt: stale });
  });

  it("still answers from the timetable when that old reading is from overnight", () => {
    const stale = iso(NIGHT - 61 * 60_000);
    const view = arrivalView(
      input({ data: nightArrivals({ timestamp: stale, server_time: stale }) }),
    );
    expect(view.kind).toBe("outsideService");
  });

  it("lets upstream win when the station's line has no timetable entry", () => {
    const view = arrivalView(input({ lines: [] as LineKey[] }));
    expect(view.kind).toBe("arrivals");
  });

  it("treats a station as running while any of its lines is", () => {
    // Krung Thep Aphiwat serves Dark Red (05:00) and Light Red (05:30).
    expect(stationServicePhase([], NOON).status).toBe("running");
    expect(stationServicePhase(["sukhumvit"], NOON).status).toBe("running");
    const night = stationServicePhase(["sukhumvit"], NIGHT);
    expect(night.status).toBe("notStarted");
    expect(night.first).toBe("05:15");
  });

  it("keeps the horizon tight enough to be worth trusting", () => {
    expect(TRUST_LIVE_WITHIN_MIN).toBeGreaterThan(0);
    expect(TRUST_LIVE_WITHIN_MIN).toBeLessThan(30);
  });
});
