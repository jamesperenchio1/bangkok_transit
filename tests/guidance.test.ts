import { afterEach, expect, it, vi } from "vitest";
import { stationsByCode } from "@/data/stations";
import { checkDirection } from "@/lib/direction-check";
import { goSteps } from "@/lib/go-steps";
import { stepId, rememberTrip, previousTrip, endTrip } from "@/lib/journey-memory";
import { findPath } from "@/lib/transit-graph";

afterEach(() => { vi.unstubAllGlobals(); });
const ride = goSteps(findPath("CEN","N2")!)[0];
const fix = (code:string) => ({...stationsByCode.get(code)!,accuracy:15});
it("checks direction only with reliable fixes on distinct stations", () => {
  if (ride.kind !== "ride") throw Error("Expected a ride");
  const siam = checkDirection(ride,fix("CEN"));
  expect(siam?.reversed).toBe(false);
  expect(checkDirection(ride,fix("N1"),siam)?.reversed).toBe(false);
  expect(checkDirection(ride,fix("E1"),siam)?.reversed).toBe(true);
  expect(checkDirection(ride,{...fix("E1"),accuracy:80},siam)).toBeUndefined();
  expect(checkDirection(ride,null,siam)).toBeUndefined();
});

it("stores only the rail trip and step, and forgets completed or expired trips", () => {
  const entries = new Map<string,string>();
  vi.stubGlobal("localStorage", {
    setItem: (k:string, v:string) => entries.set(k,v),
    getItem: (k:string) => entries.get(k) ?? null,
    removeItem: (k:string) => entries.delete(k),
  });
  rememberTrip("CEN","N2",ride);
  expect(previousTrip()?.step).toBe(stepId(ride));
  const key = "bts:guidance:1";
  const data = JSON.parse(localStorage.getItem(key)!);
  expect(Object.keys(data).sort()).toEqual(["from","step","time","to"]);
  localStorage.setItem(key,JSON.stringify({...data,time:Date.now()-10800001}));
  expect(previousTrip()).toBeNull();
  endTrip();
  expect(localStorage.getItem(key)).toBeNull();
});
