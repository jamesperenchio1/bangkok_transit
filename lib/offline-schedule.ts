import type { ScheduleBand, ScheduleMap, StationSchedule } from "./bts-schedule";

export const SCHEDULE_KEY = "bts:timetable:v1";
const clock = /^(?:[01]\d|2[0-4]):[0-5]\d$/;

function bands(value: unknown): value is ScheduleBand[] {
  return Array.isArray(value) && value.every(b =>
    b && clock.test(b.from) && clock.test(b.to) && Array.isArray(b.every) &&
    b.every.length && b.every.every((n: number) => Number.isFinite(n) && n > 0 && n < 180));
}

export function validSchedules(input: unknown): ScheduleMap {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([code, s]: [string, StationSchedule]) =>
    /^[A-Z0-9]+$/.test(code) && s && (s.first === "" || clock.test(s.first)) && (s.last === "" || clock.test(s.last)) &&
    bands(s.weekday) && bands(s.holiday)));
}

export function readSchedules(): ScheduleMap {
  try {
    return validSchedules(JSON.parse(localStorage.getItem(SCHEDULE_KEY) || "{}"));
  } catch {
    return {};
  }
}

// The upstream publishes a complete map, including retained schedules during
// partial outages. Reject partial/corrupt replacements, including empty polls.
export function saveSchedules(input: unknown): ScheduleMap | null {
  const clean = validSchedules(input);
  if (!Object.keys(clean).length || Object.keys(clean).length !== Object.keys(input as object).length) return null;
  try {
    const json = JSON.stringify(clean);
    if (localStorage.getItem(SCHEDULE_KEY) !== json) localStorage.setItem(SCHEDULE_KEY, json);
  } catch {
    // Private browsing or quota exhaustion still allows in-memory use.
  }
  return clean;
}
