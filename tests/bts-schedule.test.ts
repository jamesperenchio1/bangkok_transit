import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchSchedules, headwayLabel, scheduleNow, type StationSchedule } from "../lib/bts-schedule";

/**
 * Bangkok is UTC+7 with no DST, so these instants are exact: 02:00Z is 09:00
 * there, and 2026-12-07 is a Monday.
 */
const MONDAY_0900 = Date.parse("2026-12-07T02:00:00Z");
const MONDAY_1200 = Date.parse("2026-12-07T05:00:00Z");
const MONDAY_0400 = Date.parse("2026-12-06T21:00:00Z");
const SUNDAY_1200 = Date.parse("2026-12-06T05:00:00Z");

const schedule: StationSchedule = {
  weekday: [
    { from: "07:00", to: "09:30", every: [2.5, 5] },
    { from: "09:30", to: "16:00", every: [6.3] },
  ],
  holiday: [{ from: "06:00", to: "24:00", every: [8] }],
  first: "05:27",
  last: "00:04",
};

describe("scheduleNow", () => {
  it("uses the weekday band covering the Bangkok clock, not the device's", () => {
    expect(scheduleNow(schedule, MONDAY_0900)).toEqual({ kind: "service", every: [2.5, 5] });
    expect(scheduleNow(schedule, MONDAY_1200)).toEqual({ kind: "service", every: [6.3] });
  });

  it("takes the holiday bands at the weekend", () => {
    expect(scheduleNow(schedule, SUNDAY_1200)).toEqual({ kind: "service", every: [8] });
  });

  it("falls back to the first and last train outside every band", () => {
    expect(scheduleNow(schedule, MONDAY_0400)).toEqual({ kind: "closed", first: "05:27", last: "00:04" });
  });

  it("returns null when there is no timetable at all", () => {
    expect(scheduleNow(null, MONDAY_0900)).toBeNull();
    expect(scheduleNow(undefined, MONDAY_0900)).toBeNull();
  });

  it("survives a malformed document instead of throwing", () => {
    const broken = { weekday: "nope", holiday: [{ from: "x", to: 1, every: ["8"] }], first: 5, last: null };
    expect(scheduleNow(broken as unknown as StationSchedule, MONDAY_1200)).toBeNull();
  });
});

describe("headwayLabel", () => {
  it("shows one number when the pattern is single, a range when it isn't", () => {
    expect(headwayLabel([6.3])).toBe("6.3");
    expect(headwayLabel([5, 2.5])).toBe("2.5–5");
  });
});

describe("fetchSchedules", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps a station's timetable into bands and first/last trains", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push(new URL(String(url)).pathname);
      const body = JSON.parse(String(init.body));
      if (String(url).includes("StationList")) {
        return Response.json({ data: [{ StationList: [{ StationKey: "N1", StationId: 7 }] }] });
      }
      if (String(url).includes("FrequencyStation")) {
        expect(body).toEqual({ StationID: 7 });
        return Response.json({
          data: [
            {
              Day: [{ ServiceHours: "09:30 - 16:00", Time: ["6.30"] }],
              Holiday: [{ ServiceHours: "06:00 - 24:00", Time: ["8.00"] }],
            },
          ],
        });
      }
      return Response.json({
        data: {
          StationInfo: {
            FirstTrain: [{ Time: "05:46" }, { Time: "05:27" }],
            LastTrain: [{ Time: "23:58" }, { Time: "00:04" }],
          },
        },
      });
    });

    const result = await fetchSchedules(["N1"]);
    expect(result.N1).toEqual({
      weekday: [{ from: "09:30", to: "16:00", every: [6.5] }],
      holiday: [{ from: "06:00", to: "24:00", every: [8] }],
      first: "05:27",
      last: "00:04",
    });
    expect(calls).toEqual(["/mobapi-routemap/api/RouteMap/StationList", "/mobapi-routemap/api/Service/FrequencyStation", "/mobapi-routemap/api/RouteMap/FirstTrainLastTrain"]);
  });

  it("drops a station the upstream doesn't know instead of failing the batch", async () => {
    vi.stubGlobal("fetch", async (url: string) =>
      String(url).includes("StationList")
        ? Response.json({ data: [{ StationList: [{ StationKey: "N1", StationId: 7 }] }] })
        : Response.json({ data: [] }),
    );
    expect(await fetchSchedules(["S1"])).toEqual({});
  });
});
