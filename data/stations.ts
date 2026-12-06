import raw from "./stations.json";
import curated from "./station-exits.json";

export type LineKey =
  | "sukhumvit"
  | "silom"
  | "gold"
  | "yellow"
  | "pink"
  | "blue"
  | "purple"
  | "arl"
  | "srtDarkRed"
  | "srtLightRed";

export interface StationLine {
  line: LineKey;
  name: string;
  color: string;
}

export interface Station {
  /** Stable internal id: the key in the line/interchange/fare data and in
   * `?from=`/`?to=` links and page slugs, so it must never be renumbered. For
   * BTS stations it is the arrival-API code ("N1", "E5"); for the other lines
   * it is a locally assigned code ("BL07", "A03") that does NOT match the
   * operator's. Show `displayCode` to people, never this. */
  code: string;
  /**
   * The operator's official station code(s), when it differs from `code`
   * ("BL01" for Tha Phra, "RN01 / RW01" for Krung Thep Aphiwat, which carries
   * a code on each SRT Red line). Use `shownCode` / `codeAliases`.
   */
  displayCode?: string;
  nameEn: string;
  nameTh: string;
  lines: StationLine[];
  hasLiveArrivals: boolean;
  /** Real-world GPS coordinates - every station has these now (backfilled
   * from BMA's public GIS data, see scripts/build-stations.ts), used both for
   * rendering on the interactive map and the "Open in Google Maps" link. */
  lat: number;
  lon: number;
  /** Optional exit/landmark hints for tourists. */
  exits?: string[];
  landmark?: string;
}

/** Hand-curated exit/landmark facts, keyed by station code. See `stations`. */
export type StationFactsFields = Pick<Station, "exits" | "landmark">;

/**
 * Two sources feed a station's exits and landmark. The OSM import in
 * `scripts/fetch-station-details.ts` fills them into `stations.json`, but OSM
 * maps entrances at only about half the network, and re-running the import
 * cannot invent what nobody surveyed. This overlay is where a person adds the
 * rest from the operator's own station page: it wins field by field, and a
 * station with neither source keeps no facts row at all rather than a guessed
 * one. `npm run report:gaps` lists what is still missing.
 */
export const stationFactsOverlay = curated as Record<string, StationFactsFields>;

export const stations: Station[] = (raw as Station[]).map((station) => {
  const facts = stationFactsOverlay[station.code];
  if (!facts) return station;
  return {
    ...station,
    exits: facts.exits ?? station.exits,
    landmark: facts.landmark ?? station.landmark,
  };
});

/** The code to show a rider: the official one when we hold it, else the id. */
export const shownCode = (s: Station): string => s.displayCode ?? s.code;

/** Every official code of a station ("RN01 / RW01" -> ["RN01", "RW01"]), for search. */
export const codeAliases = (s: Station): string[] => shownCode(s).split("/").map((c) => c.trim());

export const stationsByCode = new Map(stations.map((s) => [s.code, s]));

export const liveStations = stations.filter((s) => s.hasLiveArrivals);

/**
 * The public page for a station, `siam-cen`. It lives here rather than in
 * lib/seo so the map cards can link to it without pulling the SEO/JSON-LD
 * bundle into the client; lib/seo re-exports it for the pages and tests.
 */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `siam-cen`, `mo-chit-n8`: the name for keywords, the code for uniqueness. */
export function stationSlug(s: Station): string {
  return `${slugify(s.nameEn)}-${s.code.toLowerCase()}`;
}

export const stationPath = (s: Station) => `/stations/${stationSlug(s)}`;
