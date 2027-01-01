import { expect, it } from "vitest";
import { usableFix, withinRailWalk } from "../lib/rail-access";
import { stationsByCode } from "../data/stations";

it("never treats a distant GPS fix as a walk to Kheha", () => {
  const station = stationsByCode.get("E23")!;
  expect(withinRailWalk({lat:12.59,lon:100.6}, station)).toBe(false);
  expect(withinRailWalk({...station,lat:station.lat+0.003},station)).toBe(true);
});

it("rejects stale, inaccurate and invalid fixes", () => {
  const fix = {latitude:13.75, longitude:100.52, accuracy:10};
  expect(usableFix(fix,99000,100000)).toBe(true);
  expect(usableFix(fix,10000,100000)).toBe(false);
  expect(usableFix({...fix,accuracy:400},99000,100000)).toBe(false);
  expect(usableFix({...fix,latitude:NaN},99000,100000)).toBe(false);
});
