import sequences from "@/data/line-sequences.json";
import { stationsByCode } from "@/data/stations";
import type { GoStep } from "./go-steps";
import { haversineMeters } from "./line-geometry";

type Ride = Extract<GoStep, {kind:"ride"}>;
type Fix = {lat:number; lon:number; accuracy:number};
export type Direction = { last: number; reversed: boolean };

// Look for observations at successive, distinct stations. A fix between
// stations, a fork or a loop is insufficient evidence of a wrong train.
export function checkDirection(ride: Ride, fix: Fix | null, prior?: Direction): Direction | undefined {
  if (!fix || fix.accuracy > 60) return undefined;
  const [start, next] = ride.stations;
  const matches = sequences[ride.line].filter(seq => seq.includes(start.code) && seq.includes(next.code));
  if (matches.length !== 1) return undefined;
  const seq = matches[0];
  if (new Set(seq).size !== seq.length) return undefined;
  const direction = seq.indexOf(next.code) - seq.indexOf(start.code);
  if (Math.abs(direction) !== 1) return undefined;
  const at = seq.findIndex(code => {
    const station = stationsByCode.get(code);
    return station && haversineMeters([station.lat,station.lon],[fix.lat,fix.lon]) <= 125;
  });
  if (at < 0 || at === prior?.last) return prior;
  return {last:at, reversed:!!prior && (at-prior.last)*direction < 0};
}
