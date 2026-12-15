import { codeAliases, stations, type Station } from "@/data/stations";
import { score } from "@/lib/fuzzy";
import { searchLocalPlaces } from "@/lib/places-index";
import type { Lang } from "@/lib/i18n";
import type { Place } from "@/lib/google-places";

export type EndpointSearchResult =
  | { key: string; kind: "station"; station: Station }
  | { key: string; kind: "place"; place: Place };

function normalize(text: string): string {
  return text.toLowerCase().replace(/[\s.\-]+/g, "");
}

const stationIndex = stations.map((station, index) => ({
  station,
  index,
  keys: [normalize(station.nameEn), normalize(station.nameTh), ...codeAliases(station).map(normalize)],
}));

/** Stations matching Thai, English or a station code, best match first. */
export function searchStations(query: string, limit = 6): Station[] {
  const q = normalize(query);
  if (!q || limit <= 0) return [];
  const hits: { station: Station; value: number; order: number }[] = [];
  for (const entry of stationIndex) {
    let best = Infinity;
    for (const key of entry.keys) {
      const s = score(q, key);
      if (s !== null && s < best) best = s;
    }
    if (best !== Infinity) hits.push({ station: entry.station, value: best, order: entry.index });
  }
  hits.sort((a, b) => a.value - b.value || a.order - b.order);
  return hits.slice(0, limit).map((h) => h.station);
}

/**
 * Combined station + bundled local place results for the inline combobox.
 * Everything is local/synchronous: the bundled places file is imported, so
 * search answers offline with no request and no billing.
 */
export function searchEndpointResults(
  query: string,
  lang: Lang,
  limits: { stations?: number; places?: number } = {},
): EndpointSearchResult[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const stationResults = searchStations(trimmed, limits.stations ?? 6).map(
    (station): EndpointSearchResult => ({ key: `s-${station.code}`, kind: "station", station }),
  );
  // One-character queries are almost always a code prefix; place noise isn't useful yet.
  const placeResults =
    trimmed.length >= 2
      ? searchLocalPlaces(trimmed, limits.places ?? 5, lang).map(
          (place): EndpointSearchResult => ({ key: `p-${place.id}`, kind: "place", place }),
        )
      : [];
  return [...stationResults, ...placeResults];
}
