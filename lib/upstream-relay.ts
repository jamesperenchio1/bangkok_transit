/**
 * Where the upstream calls physically go.
 *
 * Normally that is www.ebm.co.th directly. Since 2026-12-12 that origin
 * answers every non-Thai address with a bare `403` (it still serves Thai
 * lines), which a Cloudflare Worker cannot change — so the poller can be
 * pointed at a relay on a Thai connection that forwards the same request
 * (server/relay). Both callers take this config so there is one place that
 * decides the base URL and adds the relay key; nothing else in the app knows
 * the relay exists.
 *
 * Kept free of runtime imports: the poller and the timetable refresh share it,
 * and neither needs anything but string building.
 */
export interface UpstreamEndpoint {
  /** Origin base (default) or the relay that forwards to it. */
  base?: string | undefined;
  /** Shared key for the relay, sent as `x-relay-key`. Empty for the origin. */
  key?: string | undefined;
}

export const UPSTREAM_ORIGIN = "https://www.ebm.co.th/mobapi-routemap";

export function upstreamUrl(path: string, endpoint?: UpstreamEndpoint | null): string {
  const base = endpoint?.base?.trim() || UPSTREAM_ORIGIN;
  return `${base.replace(/\/+$/, "")}${path}`;
}

/** The relay's auth header, or nothing when talking to the origin itself. */
export function upstreamAuthHeaders(endpoint?: UpstreamEndpoint | null): Record<string, string> {
  return endpoint?.key ? { "x-relay-key": endpoint.key } : {};
}
