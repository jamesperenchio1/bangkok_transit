import { computeFare, type FareData } from "@/lib/fares";
import { findPath, type PathOptions, type PathResult } from "@/lib/transit-graph";
import { tripTiming } from "@/lib/trip-time";

/**
 * The few routes worth choosing between. The router already trades time against
 * changes and walking, and pricing each line out finds cheaper ways; anything
 * that is not a real difference to a rider is dropped. (The search variants
 * come from the archived V2 product.)
 */
export type RouteLabel = "fastest" | "cheapest" | "fewestChanges" | "leastWalking";

export interface RouteOption {
  path: PathResult;
  labels: RouteLabel[];
  /** Ride, changes and the first wait. */
  minutes: number;
  /** Null when some ride has no published fare. */
  fare: number | null;
}

const MATERIAL_MINUTES = 3;
const MATERIAL_BAHT = 5;
const MATERIAL_WALK_METERS = 150;
/** A cheaper route this much slower is not an offer anyone takes. */
const MAX_EXTRA_MINUTES = 30;

const signature = (path: PathResult) => path.legs.map((l) => `${l.mode}:${l.line ?? ""}:${l.station.code}`).join("|");

export function routeOptions(
  fromCode: string,
  toCode: string,
  { base = {}, fares = null, now = Date.now() }: { base?: PathOptions; fares?: FareData | null; now?: number } = {},
): RouteOption[] {
  const fastest = findPath(fromCode, toCode, base);
  if (!fastest) return [];

  const variants: PathOptions[] = [{ ...base, fewerChanges: true }, { ...base, avoidWalking: true }];
  for (const line of new Set(fastest.legs.map((l) => l.line))) {
    if (line) variants.push({ ...base, unusedLines: [...(base.unusedLines ?? []), line] });
  }

  const price = (path: PathResult) => {
    const fare = computeFare(path, fares, new Date(now));
    return fare?.complete ? fare.total : null;
  };
  const seen = new Map<string, RouteOption>();
  for (const path of [fastest, ...variants.map((options) => findPath(fromCode, toCode, options))]) {
    if (!path || seen.has(signature(path))) continue;
    seen.set(signature(path), { path, labels: [], minutes: tripTiming(path, null, now).minutes, fare: price(path) });
  }
  const all = [...seen.values()];
  // The first is the router's own answer under the rider's preferences: it
  // stays first and stays the default, whatever the alternatives do.
  const [first, ...rest] = all;
  first.labels.push("fastest");

  const chosen = [first];
  const offer = (label: RouteLabel, pick: RouteOption | undefined) => {
    if (!pick || pick.minutes - first.minutes > MAX_EXTRA_MINUTES) return;
    if (!chosen.includes(pick)) chosen.push(pick);
    pick.labels.push(label);
  };
  const best = (by: (o: RouteOption) => number) => [...rest].sort((a, b) => by(a) - by(b) || a.minutes - b.minutes)[0];

  if (first.fare !== null) {
    const cheap = best((o) => o.fare ?? Infinity);
    if (cheap?.fare !== null && cheap && first.fare - cheap.fare! >= MATERIAL_BAHT) offer("cheapest", cheap);
  }
  const simple = best((o) => o.path.changes);
  if (simple && simple.path.changes < first.path.changes) offer("fewestChanges", simple);
  const dry = best((o) => o.path.walkMeters);
  if (dry && first.path.walkMeters - dry.path.walkMeters >= MATERIAL_WALK_METERS) offer("leastWalking", dry);

  // A preference can find something quicker than the penalised first search.
  const quicker = best((o) => o.minutes);
  if (quicker && first.minutes - quicker.minutes >= MATERIAL_MINUTES && !chosen.includes(quicker)) chosen.push(quicker);

  return chosen;
}
