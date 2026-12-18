# Bangkok Transit

**[bangkok-transit.com](https://bangkok-transit.com)** — a journey-first, installable PWA for every operating rail line in Bangkok (BTS, MRT Blue/Purple/Yellow/Pink, Gold, Airport Rail Link, SRT Red). Plan a journey between stations or places, compare alternatives, follow step-by-step guidance, save places and recent trips, and explore the network on a MapLibre map with OpenFreeMap tiles. BTS stations show live train arrivals. English and Thai.

<p>
  <img src="docs/screenshot-station.png" width="270" alt="Siam station card with live arrivals in both directions">
  <img src="docs/screenshot-route-map.png" width="270" alt="A route from National Stadium to Thailand Cultural Centre highlighted on the map">
  <img src="docs/screenshot-route.png" width="270" alt="The route sheet: stops, changes, walking transfer, boarding direction and live times">
</p>

The site root **/** is the V2 journey-first app (`components/v2/**`). The classic map and route sheet remain available as a compatibility fallback at **[/classic](https://bangkok-transit.com/classic)** (noindex), and **/v2** is a working noindex alias for the root that preserves `?from=&to=` and hash deep links. V2 makes zero Google runtime requests and needs no Google key; its search uses only the bundled local station and place data. The classic fallback still carries the legacy opt-in Google map, Google Places search and walking-geometry call when a build has a key — none of those are loaded on the default V2 path.

## Highlights

- **Costs don't grow with users.** Live arrivals are polled once, centrally, by a single Cloudflare Durable Object and published as one JSON file behind the CDN. A thousand riders cost the same as one — everything fits Cloudflare's free tier with wide margins ([cost model](docs/architecture.md#cost-model)).
- **Honest live data.** Countdowns run on the server's clock (corrected from `Date`/`Age` headers), so a phone with a wrong clock still counts down right. If updates stall, the last-known times stay up with their age in amber instead of vanishing; past an hour the countdowns are spent, so the card says the feed paused and lets the published timetable answer rather than claiming *unavailable*. If the source API is down, the app says so.
- **An honest trip total.** Door-to-door time includes the wait for the first train — live when BTS data is fresh, otherwise the published headway — and the sheet warns when a trip is outside service hours or near the last train.
- **Works offline.** After one visit the V2 app shell, its lazy screens and the local routing/fare/search data are precached, so `/` opens offline and planning, saving and station cards keep working; live times pause with an "Offline" notice. Explore caches OpenFreeMap tiles as they load (bounded to 3,000 entries), while the classic `/classic` fallback keeps the one-time background map warm-up and full offline map download. Well-known places are bundled and searchable offline; Google Places exists only as the classic fallback's opt-in search.
- **"Your station" alert.** Turn on *Alert me near my stop* in the route sheet to get a chime, vibration and on-screen/screen-reader alert N stops before (0–3) and at your destination, optionally at line changes. It runs entirely on-device from GPS, so it works offline (keep the screen on; GPS is weak underground). The chime is requested as a playback sound so the iPhone silent switch does not mute it; iPhones have no web vibration API, so there it is sound and on-screen only.
- **Accessible.** WCAG 2.2 AA target: zoomable page, skip link and landmarks, a keyboard/screen-reader station list as an alternative to the map canvas, an ARIA combobox search, a labelled route dialog with announcements, contrast-checked colours, 44 px targets, reduced-motion support (one rule covers every animation), text (not colour alone) for lines, and axe checks in the e2e suite.
- **Feels direct.** The route draws itself from origin to destination, walks are round dots, the route sheet drags between snaps, and tapping a station highlights it, lists its lines and keeps its card on screen — on the default map and the optional Google one ([motion and interaction](docs/architecture.md#motion-and-interaction-libmotionts-librouterevealts-appglobalscss)).
- **Light and dark maps.** The basemap follows the app theme (OpenFreeMap Liberty by day, Dark at night) and still works offline; switching themes re-applies the transit lines and labels without reloading the map.
- **Real routing.** 192 stations, branches and the MRT Blue loop modelled explicitly, curated walking interchanges, Dijkstra over (station, line) states with a minutes-based cost model.
- **Resilient backend.** The poller backs off when the upstream is down, keeps an outage history, skips writes when nothing changed, and is restarted by a cron watchdog if its alarm chain ever stops.
- **Tested end to end.** Unit tests for routing, data invariants and the client's clock/merge logic; the poller is tested inside the real Workers runtime; Playwright drives the production build on desktop and mobile (V2 at `/`, the classic fallback at `/classic`), runs the station alert on more than 25 phone profiles (real WebKit for every iPhone, Chromium for Android), and fails on any console error or CSP violation. A scheduled job checks production every 30 minutes.

## Architecture

```
                         ┌──────────── every 90 s (backs off when upstream is down)
                         ▼
 cron (1/min, watchdog) → ArrivalsPoller (one Durable Object) → Thai relay → BTS's own
                                    │                                        (one call per station,
                                    │ arrivals.json                           encrypted request)
                                    ▼
                               R2 bucket ──→ Cloudflare CDN (live.bangkok-transit.com, s-maxage=10)
                                                    │
 bangkok-transit.com (static Next.js export) ──────┤  every browser polls the CDN copy every 15 s
                                                    ▼
                                              phones & laptops
```

The relay is one small forwarder on a Thai home connection (`server/relay/`): BTS's API has answered `403` to every non-Thai address since 2026-12-12, and a Worker cannot change its egress. The poller is still the only thing that calls the API, so the cost model is unchanged.

The site is a fully static Next.js export served as Cloudflare Workers static assets — no server code. Details, failure modes and the cost model: **[docs/architecture.md](docs/architecture.md)**. Dashboard configuration that isn't in code, and how to diagnose production: **[docs/operations.md](docs/operations.md)**.

## Stack

Next.js 16 (App Router, static export) · React 19 · TypeScript · Tailwind CSS 4 · MapLibre GL with OpenFreeMap vector tiles · Zustand · Serwist (PWA) · Cloudflare Workers, Durable Objects and R2 · Vitest · Playwright · GitHub Actions.

## Develop

Requires Node 22.

```bash
npm install
npm run dev              # http://localhost:3000 (Turbopack, no service worker)
```

| Command | What it does |
| --- | --- |
| `npm run build` | Production build (webpack + Serwist service worker) into `out/` |
| `npm start` | Build, then serve `out/` exactly as production does (`wrangler dev`, with `public/_headers`) |
| `npm run lint` | ESLint, warnings fail |
| `npm run typecheck` | Generates Next's route types, then `tsc` |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Playwright against the production build: desktop, mobile, and the phone-by-phone station-alert matrix |
| `npm run test:alert` | Only the alert matrix: iPhone Safari/Chrome, the iPhone range, Android, then desktop |
| `npm run test:perf` | Performance budget: first load on Slow 4G + 4x CPU (LCP, CLS, JS transfer) |
| `npm run check:live` | Health check of production (site headers, live data, CDN caching) |

The poller lives in [`cloudflare/poller`](cloudflare/poller) with its own `package.json`:

```bash
cd cloudflare/poller
npm install
npm test                 # runs the Durable Object in workerd with a local R2 bucket
npm run smoke            # boots the real Worker with wrangler dev, fires the cron, checks the output
npm run dev              # local poller; trigger the cron at /__scheduled
```

To point the site at a local copy of the live document, set `NEXT_PUBLIC_ARRIVALS_URL` (see `.env.example`).

## CI/CD

- **CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) on every push and PR: lint, typecheck, unit tests, production dependency audit and the Playwright suite for the site, plus a throttled first-load performance budget (`npm run test:perf`); typecheck, Workers-runtime tests, a dry-run bundle and an audit for the poller.
- **CD** is Cloudflare Workers Builds: a push to `main` builds and deploys the site (repo root) and the poller (`cloudflare/poller`). No Cloudflare credentials are stored in GitHub.
- **Monitoring** ([`.github/workflows/live-check.yml`](.github/workflows/live-check.yml)) runs `scripts/check-live.mjs` against production every 30 minutes; a failure emails the repo owner. The poller also pushes its own alert (an ntfy topic held as the `ALERT_URL` secret) on the first cycle that declares an outage, on recovery with how long it lasted, and when the relay refuses the poller's key — state changes only, never one message per failed poll.

## Data

`data/stations.json` (192 stations), `data/line-sequences.json` (per-line stop order as segments) and `data/interchanges.json` (walking transfers) are hand-maintained and guarded by `tests/data.test.ts`. Track geometry comes from the Bangkok Metropolitan Administration's public GIS service; see [`scripts/README.md`](scripts/README.md).

Live arrivals cover BTS Sukhumvit and Silom (60 stations) — the only lines with a live feed.

Ride times in route estimates come from `data/hop-times.json`: scheduled minutes between adjacent stations for BTS Sukhumvit, Silom and Gold, MRT Blue and Purple, the Airport Rail Link and both SRT Red lines, derived from the open GTFS feed of the Office of Transport and Traffic Policy and Planning (สนข./OTP, Ministry of Transport; [Namtang](https://namtang-api.otp.go.th/opendata), CC-BY 4.0). These are timetable figures, not live data. Yellow and Pink fall back to a distance/speed formula because their feed times are placeholders. Regenerate with `scripts/build-hop-times.ts`.

**Known V2 data limits (honest status):**

- **Fares**: verified against primary tables only for SRT Red (all pairs), MRT Blue by stations travelled, the Gold flat fare and the published transfer rules. BTS (non-Gold), Yellow, Pink and Airport Rail Link pair tables come from the OTP GTFS feed and are unverified; the MRT Purple per-station table is unverified; BRT has no fare data. Missing pairs show "fare unavailable", never a guess.
- **Exits & facilities**: exits/landmarks exist only where OpenStreetMap has mapped entrances (89 of 192 rail stations have exits; 103 have none) and the manual overlay is empty. There is no facilities or step-free accessibility dataset yet.
- **Schedules**: line service hours and most hop times exist, but Yellow/Pink hop times are placeholders (distance/speed estimate), only BTS has a per-station published timetable in the live document, and BRT is absent.
- **FAQ / help**: the in-app travel guide (`data/v2/faq.json`, shown under Settings → Travel guide) explains core behaviour and cites sources, but is not an exhaustive operator policy or fares manual.
- **Service advisories**: no verified advisory feed exists for any line; only the BTS live `near_end_of_service` flag is shown.
- **Map offline package / PMTiles**: not implemented yet. Explore caches OpenFreeMap vector tiles it requests through the service worker; there is no verifiable PMTiles bundle or offline package download/verify UI. Live arrivals cover BTS Sukhumvit and Silom only; other lines have no public realtime feed.
