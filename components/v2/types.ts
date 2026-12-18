import { shownCode, type Station } from "@/data/stations";
import { stationName, type Lang } from "@/lib/i18n";
import type { Place } from "@/lib/google-places";

export type Endpoint =
  | { kind: "station"; station: Station }
  | { kind: "place"; place: Place };

/** What goes into localStorage: a station code or a bundled place. */
export type EndpointRef =
  | { kind: "station"; code: string }
  | { kind: "place"; place: Place };

export interface Favorite {
  id: string;
  endpoint: EndpointRef;
  addedAt: number;
}

export interface RecentJourney {
  id: string;
  from: EndpointRef;
  to: EndpointRef;
  at: number;
}

export interface StoredActiveJourney {
  id: string;
  from: EndpointRef;
  to: EndpointRef;
  alternativeId: string;
  startedAt: number;
  /** The last step the rider confirmed manually; null means estimate from elapsed time. */
  manualStep: number | null;
}

export interface ResolvedFavorite {
  id: string;
  endpoint: Endpoint;
  addedAt: number;
}

export interface ResolvedRecent {
  id: string;
  from: Endpoint;
  to: Endpoint;
  at: number;
}

export function endpointKey(endpoint: Endpoint): string {
  return endpoint.kind === "station" ? `s:${endpoint.station.code}` : `p:${endpoint.place.id}`;
}

export function refKey(ref: EndpointRef): string {
  return ref.kind === "station" ? `s:${ref.code}` : `p:${ref.place.id}`;
}

export function toEndpointRef(endpoint: Endpoint): EndpointRef {
  return endpoint.kind === "station"
    ? { kind: "station", code: endpoint.station.code }
    : { kind: "place", place: endpoint.place };
}

export function endpointName(endpoint: Endpoint, lang: Lang): string {
  return endpoint.kind === "station" ? stationName(endpoint.station, lang) : endpoint.place.name;
}

export function endpointSecondary(endpoint: Endpoint, lang: Lang): string {
  if (endpoint.kind === "station") {
    const other = lang === "en" ? endpoint.station.nameTh : endpoint.station.nameEn;
    return [shownCode(endpoint.station), other].filter(Boolean).join(" · ");
  }
  return [endpoint.place.kind, endpoint.place.detail].filter(Boolean).join(" · ");
}

export function sameEndpoint(a: Endpoint | null, b: Endpoint | null): boolean {
  return !!a && !!b && endpointKey(a) === endpointKey(b);
}
