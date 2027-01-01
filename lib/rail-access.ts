import { haversineMeters } from "./line-geometry";

// A straight-line distance is a lower bound on the actual walk. Beyond
// this limit ask for a station rather than guessing how the rider gets there.
export const MAX_RAIL_WALK = 1500;
type Point = { lat: number; lon: number };
export function withinRailWalk(a: Point, b: Point) {
  return haversineMeters([a.lat, a.lon], [b.lat, b.lon]) <= MAX_RAIL_WALK;
}

export function usableFix(coords: Pick<GeolocationCoordinates, "latitude" | "longitude" | "accuracy">, timestamp: number, now: number) {
  return Math.abs(coords.latitude) <= 90 && Math.abs(coords.longitude) <= 180 &&
    coords.accuracy >= 0 && coords.accuracy <= 100 &&
    timestamp <= now + 5000 && now - timestamp <= 45000;
}
