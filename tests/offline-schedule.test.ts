// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { readSchedules, saveSchedules, SCHEDULE_KEY } from "@/lib/offline-schedule";
import { scheduleNow } from "@/lib/bts-schedule";
import { findPath } from "@/lib/transit-graph";
import { firstRideLeg } from "@/lib/trip-time";

const band = { from: "06:00", to: "23:00", every: [6] };
const table = { CEN: { first: "06:00", last: "23:00", weekday: [band], holiday: [band] } };
afterEach(() => localStorage.clear());

it("restores the published frequency after a cold restart without a live reading", () => {
  saveSchedules(table);
  expect(readSchedules()).toEqual(table);
  expect(scheduleNow(readSchedules().CEN, Date.UTC(2026, 0, 15, 5))).toMatchObject({ kind: "service", every: [6] });
});

it("protects a known timetable from malformed or empty updates", () => {
  saveSchedules(table);
  for (const invalid of [{}, [], null, { CEN: { ...table.CEN, weekday: [null] } }]) {
    expect(saveSchedules(invalid)).toBeNull();
    expect(readSchedules()).toEqual(table);
  }
  localStorage.setItem(SCHEDULE_KEY, "{");
  expect(readSchedules()).toEqual({});
});

it("takes the direction and station from the boarding point on real routes", () => {
  for (const [to, direction] of [["E2", "E23"], ["N2", "N24"]]) {
    const leg = firstRideLeg(findPath("CEN", to)!);
    expect(leg?.station.code).toBe("CEN");
    expect(leg?.boardToward?.code).toBe(direction);
    expect(leg?.line).toBe("sukhumvit");
  }
});
