import { stationsByCode } from "@/data/stations";
import type { GoStep } from "./go-steps";

// Store station identifiers only. Never persist the rider's GPS coordinates.
const key = "bts:guidance:1";
export function stepId(step: GoStep) {
  return step.kind === "ride"
    ? [step.line, step.stations[0].code, step.stations.at(-1)?.code].join("/")
    : "walk/" + (step.station?.code ?? "end");
}

export function rememberTrip(from: string, to: string, step: GoStep) {
  try { localStorage.setItem(key, JSON.stringify({ from, to, step:stepId(step), time:Date.now() })); }
  catch { /* Storage can be disabled. */ }
}
export function endTrip() {
  try { localStorage.removeItem(key); } catch { /* Private mode */ }
}
export function previousTrip() {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    if (!saved || typeof saved.step !== "string" || !Number.isFinite(saved.time) ||
        saved.time > Date.now() || Date.now()-saved.time > 3*3600000) return null;
    const from = stationsByCode.get(saved.from), to = stationsByCode.get(saved.to);
    if (from && to && from !== to) return {from,to,step:saved.step as string};
  } catch { /* Unavailable or invalid state */ }
  return null;
}
