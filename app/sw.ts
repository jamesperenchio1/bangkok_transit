/// <reference lib="webworker" />
import { defaultCache } from "@serwist/next/worker";
import { CacheFirst, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from "serwist";
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig, SerwistPlugin } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const OPENFREEMAP_HOST = "tiles.openfreemap.org";

// The style JSON and the vector source's TileJSON (`/planet`) are not tiles:
// they name the versioned tile URLs. Revalidate them with the network when
// online (a page refresh or Settings' manual download should pick up a new
// OpenFreeMap tile set) and fall back to the cached copy offline or after a
// slow/hanging connection. `no-cache` makes the browser revalidate with the
// origin instead of answering from its own max-age HTTP cache. Kept in its
// own small bounded cache so deleting "openfreemap-tiles" (Settings) does not
// leave an unbounded metadata cache, and so revalidation never drags 3,000
// tiles into the NetworkFirst strategy.
const openFreeMapMetadata: RuntimeCaching = {
  matcher: ({ url }) =>
    url.hostname === OPENFREEMAP_HOST && (url.pathname.startsWith("/styles/") || url.pathname === "/planet"),
  handler: new NetworkFirst({
    cacheName: "openfreemap-metadata",
    networkTimeoutSeconds: 4,
    fetchOptions: { cache: "no-cache" },
    plugins: [
      new ExpirationPlugin({
        maxEntries: 16,
        maxAgeSeconds: 60 * 60 * 24 * 30,
        maxAgeFrom: "last-used",
      }),
    ],
  }),
};

// Vector tiles (whose URL is versioned by the TileJSON above), sprites and
// glyphs. They are immutable for a given URL, so CacheFirst is right, but the
// cache is bounded: the full Bangkok warm-up is ~377 tiles and the cap covers
// years of panning without growing without limit. `purgeOnQuotaError` lets a
// full storage quota drop this large cache instead of failing.
const openFreeMapCache: RuntimeCaching = {
  matcher: ({ url }) => url.hostname === OPENFREEMAP_HOST,
  handler: new CacheFirst({
    cacheName: "openfreemap-tiles",
    plugins: [
      new ExpirationPlugin({
        maxEntries: 3000,
        maxAgeSeconds: 60 * 60 * 24 * 90,
        purgeOnQuotaError: true,
      }),
    ],
  }),
};

// Live arrivals must never come from a cache. defaultCache's catch-all
// cross-origin rule would answer from a stored copy (up to an hour old) when
// the network fails or is slow, and that copy's old Date header would wind
// the client's server clock back (lib/arrivals-store.ts), making stale times
// look live. The client already keeps last-known times itself.
const liveArrivals: RuntimeCaching = {
  matcher: ({ url }) => url.pathname.endsWith("/arrivals.json"),
  handler: new NetworkOnly(),
};

// Report reports are payloads, never reusable responses, and the report
// Worker's /health must be live too.
const reports: RuntimeCaching = {
  matcher: ({ url }) => url.hostname === "reports.bangkok-transit.com",
  handler: new NetworkOnly(),
};

// Google Places and Maps are only fetched when the rider opts into Google.
// They stay live and uncached: Google's terms limit how long Places content
// may be stored, and a cached map script would outlive a key rotation.
const googleMaps: RuntimeCaching = {
  matcher: ({ url }) =>
    url.hostname === "places.googleapis.com" ||
    url.hostname === "maps.googleapis.com" ||
    url.hostname === "maps.gstatic.com",
  handler: new NetworkOnly(),
};

// The offline fallback is served for any navigation the network and the
// runtime page cache both miss - a link to a page this device never visited,
// opened in a tunnel.
const OFFLINE_URL = "/offline";

// Last resort if even the precached fallback is gone (a half-finished
// install). Inline and self-contained: an offline page that needs a
// resource from the network is not an offline page.
const OFFLINE_FALLBACK_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>You're offline</title><style>body{margin:0;min-height:100dvh;display:grid;place-content:center;gap:1rem;padding:2rem;font:16px/1.5 system-ui,sans-serif;background:#fff;color:#171717;text-align:center}a{color:#15803d}</style></head><body><h1 style="font-size:1.25rem">You're offline</h1><p>This page isn't saved on this device yet. The map and the lines you have opened still work.</p><p><a href="/">Open the map</a></p></body></html>`;

// Explicit page cache. @serwist/next's defaultCache is not safe for pages:
// its HTML matcher keys on a request Content-Type header that navigations do
// not send, so documents fall through to its same-origin "others" rule, which
// caches every URL (query strings included) and stores whatever comes back.
// Here only clean same-origin document URLs are cached, only real 200 HTML
// responses are stored, and the cache is bounded (32 pages, 24 hours).
// Query-string navigations are NetworkOnly below: shared links like
// `/?from=...` still get the precached shell (PrecacheRoute ignores query
// parameters), but `/some-page?utm=...` never creates a cache entry.
const PAGE_CACHE = "navigation-pages";
const PAGE_CACHE_MAX_ENTRIES = 32;
const PAGE_CACHE_MAX_AGE_SECONDS = 60 * 60 * 24;

const cacheablePage: SerwistPlugin = {
  async cacheWillUpdate({ response }) {
    if (response.status !== 200 || response.type !== "basic") return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("text/html")) return null;
    // A response with the redirected flag cannot satisfy a top-level
    // navigation in the browser. If the static host redirected (for example
    // to a canonical trailing-slash URL), store a clean copy instead.
    if (response.redirected) {
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    return response;
  },
};

const cachedPages: RuntimeCaching = {
  matcher: ({ request, url, sameOrigin }) =>
    sameOrigin &&
    !url.pathname.startsWith("/api/") &&
    (request.mode === "navigate" || request.destination === "document") &&
    url.search === "",
  handler: new NetworkFirst({
    cacheName: PAGE_CACHE,
    networkTimeoutSeconds: 5,
    plugins: [
      cacheablePage,
      new ExpirationPlugin({
        maxEntries: PAGE_CACHE_MAX_ENTRIES,
        maxAgeSeconds: PAGE_CACHE_MAX_AGE_SECONDS,
        maxAgeFrom: "last-used",
      }),
    ],
  }),
};

// Catch every remaining same-origin navigation (including query-string URLs)
// before defaultCache sees it, so nothing can cache arbitrary navigations.
const uncachedNavigations: RuntimeCaching = {
  matcher: ({ request, sameOrigin }) =>
    sameOrigin && (request.mode === "navigate" || request.destination === "document"),
  handler: new NetworkOnly(),
};

// Runtime page caches are per-build: an HTML page cached by an older build
// references hashed chunks that the new worker's precache no longer has, so
// serving it after an update yields a blank page / 404 lazy chunks. Activation
// only happens for a newly installed worker (on the first visit the caches are
// empty), so drop them when the worker activates and let the current build
// repopulate them.
const PAGE_RUNTIME_CACHES = [PAGE_CACHE, "pages", "pages-rsc", "pages-rsc-prefetch", "others"];
const runtimeCacheName = (name: string) => `serwist-${name}-${self.registration.scope}`;
self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all(PAGE_RUNTIME_CACHES.map((name) => self.caches.delete(runtimeCacheName(name)))).then(() => undefined),
  );
});

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  // The shell ("/", added in next.config.ts) is precached, so a cold start
  // offline - or online - answers from the cache at once instead of waiting
  // out a network timeout. Query strings are ignored so a shared
  // `/?from=N8&to=CEN` link opens offline too: the route is read client-side.
  precacheOptions: { cleanupOutdatedCaches: true, ignoreURLParametersMatching: [/.*/] },
  // A new worker waits instead of taking over: taking over mid-session used
  // to leave the open page asking the new build for lazy chunks that no
  // longer existed (404 -> blank sheet); the rider now chooses when to
  // reload (components/ServiceWorkerUpdate.tsx). `clientsClaim` only affects
  // activation, so it is safe to keep: it lets the very first worker control
  // the page it was installed from, which is what makes the first-visit map
  // warm actually land in the cache. A waiting *update* never activates until
  // the rider accepts, so it cannot claim anything early.
  clientsClaim: true,
  //
  // No `message` listener is needed for that: with skipWaiting false,
  // Serwist's own constructor registers one that calls self.skipWaiting() on
  // `{ type: "SKIP_WAITING" }` (node_modules/serwist -> Serwist).
  // The precached shell is the fastest and most reliable first response on a
  // weak connection. Navigation preload made the strategy wait on the network
  // first, so a hanging request defeated the cache.
  navigationPreload: false,
  runtimeCaching: [
    liveArrivals,
    reports,
    googleMaps,
    openFreeMapMetadata,
    openFreeMapCache,
    cachedPages,
    uncachedNavigations,
    ...defaultCache,
  ],
});

serwist.setCatchHandler(async ({ request }) => {
  // Only navigations get a page back; a failed tile or chunk is left to fail
  // so the app's own fallbacks (stationLineSegments, last-known arrivals) run.
  if (request.mode === "navigate" || request.destination === "document") {
    const cached = await serwist.matchPrecache(OFFLINE_URL);
    if (cached) return cached;
    return new Response(OFFLINE_FALLBACK_HTML, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
  return Response.error();
});

serwist.addEventListeners();
