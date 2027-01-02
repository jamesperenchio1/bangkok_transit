<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Bangkok Transit — Agent Guide

A static, installable map of every operating Bangkok rail line with routing and
live BTS arrivals, live at bangkok-transit.com. Read `README.md` first, then
`docs/architecture.md` (data flow, cost model, failure modes) and
`docs/operations.md` (deployment, dashboard-only config, runbook).

## Non-negotiables

- **Costs must not scale with users.** Nothing per-user may reach a server
  that does work: page views are static assets, live data is one CDN-cached
  file written by one Durable Object. Don't add API routes, per-user fetches
  to the upstream, or anything that needs a paid plan. Keep the Cloudflare
  free-tier numbers in `docs/architecture.md#cost-model` true.
  - Default users stay on MapLibre/OpenFreeMap and make zero Google requests
    on their own. The map is cached on the device so it works offline; that is
    why it is the default. The opt-in Google map, Google Places search and the
    one-shot walking-geometry lookup are the deliberate exceptions: the first
    two only when chosen, the last once per place destination (cached 7 days,
    straight line if there is no key or the call fails). They use a browser key
    restricted by HTTP referrer and API, with daily quotas and a budget alert.
    They are billed per request when enabled; never put them in the default path.
  - **The one server-code exception, waived by the owner:** the paid x402 API for AI agents
    (`worker/`, served under `/api/*`). It is the site's only server code, it runs
    only for `/api/*` (`assets.run_worker_first` in `wrangler.jsonc` must stay
    exactly `["/api/*"]`), and every call that costs us anything is paid for by
    its caller. Never put a Worker, or any per-request work, in front of pages,
    the map or the data files, and never serve paid data without payment
    (`tests/x402-worker.test.ts` checks that every paid route answers 402 unpaid).
- **Never per-user calls to the arrivals upstream.** Live times come from the
  API behind www.bts.co.th (`www.ebm.co.th/mobapi-routemap`, encrypted request
  — see `lib/bts-tta.ts`). It has no batch endpoint and is not ours; only
  `cloudflare/poller` talks to it, and only through the Thai relay in
  `server/relay/` (since 2026-12-12 the origin answers `403` to every
  non-Thai address). The base URL and key come from `lib/upstream-relay.ts`;
  don't hard-code the origin anywhere else.
- **Honest live data.** Old readings are shown as last-known with their age
  (amber); past an hour the countdowns stop and the card says the feed paused,
  and past six hours the reading is dropped. An outage is named as such — but
  the app never says "unavailable" while it holds a real reading.
- **The UI is considered done** — change it only to fix bugs or when asked.
  Such changes go through the shared modules and the motion system: keep them
  in the shared modules (see Layout) so both maps match, and keep every
  animation behind `motionDuration()` / the CSS reduce-motion rules (see
  "Motion and interaction" in `docs/architecture.md`).
- No AI features in the app.

## Layout

- `app/` — the single page (`page.tsx`: route state, URL sync), layout
  (metadata, preloads), service worker (`sw.ts`, Serwist), error boundary.
- `components/TransitMap.tsx` — MapLibre GL map (OpenFreeMap vector tiles):
  GeoJSON sources/layers for lines, route, stations, labels, GPS. Station
  cards are MapLibre popups rendered as separate React roots, which is why
  language lives in a Zustand store (`lib/i18n.ts`), not context.
  `window.__map` exposes the map for debugging and e2e.
- `components/GoogleTransitMap.tsx` — the opt-in Google basemap (Settings →
  Map). It must stay a *twin* of `TransitMap`, not a second app: everything
  that decides **what** to draw lives in shared, library-free modules —
  `lib/map-data.ts` (station visuals, line/route geometry, label text,
  camera padding, tap-target size, card reveal), `lib/route-reveal.ts` (route
  draw-in), `lib/train-model.ts` (train placement, text, arrow shape),
  `lib/label-layout.ts` (collision), `components/map-cards.tsx` (station /
  place / train cards) — and both maps only differ in **how** they draw it.
  Change what the map shows in those modules first; never in one map only.
  `lib/map-provider.ts` decides which map mounts and falls back to MapLibre
  (offline, no key, load failure). `components/google-layer.ts` is the one
  DOM overlay the Google map keeps its markers in (zero-size anchors, so a
  dot is exactly on its coordinate).
- `components/settings/` — Settings: a category list plus one section at a
  time (full screen on phones). Rows are data in `catalog/*.ts`; every stored
  setting is owned by one section in `SECTION_KEYS` (a test pins it).
- The journey flow is destination first: `components/planner/` (the "Where
  to?" dock under the map and the From/To bar), `components/StationSearch.tsx`
  (one full-screen picker for either end; choosing a destination plans from the
  device's position), `lib/itinerary.ts` (the few route options offered) and
  `components/GoView.tsx` + `lib/go-steps.ts` (Start mode: one instruction at a
  time). Trip times shown anywhere come from `tripTiming()` with both walks.
- `components/RoutePanel.tsx` — the route sheet (legs, walks, boarding
  direction, live times at each boarding point). The sheet drags between snaps
  (grabber + header); tapping a stop asks the map to show it.
- `lib/motion.ts` — the shared motion constants (easing, route draw-in time,
  how long a card lingers after a choice). Durations are design values: wrap
  them in `motionDuration()` where used.
- `lib/transit-graph.ts` — routing (see below). `lib/line-geometry.ts` —
  curved track between stations from `public/line-geometry.json`.
- `lib/arrivals-store.ts` / `lib/use-arrivals.ts` — the one client polling
  loop, server-clock correction, last-known handling.
- `lib/bts.ts` (upstream client + validation), `lib/arrivals-document.ts`
  (the published document, shared by the poller and the browser — keep it
  free of runtime-specific imports).
- `cloudflare/poller/` — separate Worker: `src/index.ts` (the
  `ArrivalsPoller` Durable Object + cron watchdog), `src/schedule.ts` (pure
  scheduling/health logic). Own `package.json`, tests in `test/`.
- `worker/` + `lib/paid-api.ts` — the paid x402 API (`/api/v1`): `lib/paid-api.ts`
  is the price table and the data each endpoint returns (pure); `worker/app.ts`
  is the Hono app with the payment middleware; `worker/index.ts` is the entry.
  Prices live only in `PAID_ENDPOINTS`; `public/openapi.json` and `llms.txt`
  are tested against it. See `docs/architecture.md#paid-api-x402`.
- `server/relay/` — the forwarder on the Thai home server that the poller calls
  instead of the origin (`relay.mjs`, its systemd unit, a README runbook). A
  dumb pass-through: no BTS crypto, no caching, no logging. The public
  hostname is published by the home server's Cloudflare Tunnel, so it can only
  be changed in the dashboard.
- `app/(content)/`, `lib/seo.ts`, `lib/llms.ts` — static SEO pages (lines, stations, routes), sitemap/robots/llms.txt; see `docs/architecture.md#seo-and-ai-discoverability`. New pages need unique title/description via `pageMeta()`.
- `data/` — `stations.json`, `line-sequences.json`, `interchanges.json`
  (hand-maintained; see `scripts/README.md` for how to add stations).

## Routing model

`line-sequences.json` maps each line to **segments** (ordered stop lists).
Consecutive codes are adjacent; branches are extra segments sharing a station;
MRT Blue is one segment visiting Tha Phra twice. Termini are segment ends —
used for "board toward X" and to match BTS live platforms (`direction_key`).
A loop-closing end hands over to the other end, so every Blue train ends at
Lak Song; where both ways out of a station end at the same place the leg also
carries `boardVia` (the next station) so the rider can pick the platform. Each
segment is a separate *service*: switching segment on one line (Pink trunk ↔
Muang Thong Thani spur) is a change.
`interchanges.json` lists walking transfers between distinct stations;
same-building interchanges are one node with several `lines`. `findPath`
runs Dijkstra over (station, mode, service) states with a minutes cost model and
returns legs with `mode: "start" | "ride" | "walk"`.

A place picked from search routes through the station that gets there soonest,
not the geographically nearest: `lib/place-station.ts` compares the closest few
by `findPath(...).minutes + walkEstimate(meters)` (one minute of tie-break in
favour of the nearest). The route then ends with the walk to the place, a trail of round
dots on both maps and counted in the sheet's total (`finalWalk`).

A station's `code` is a stable **internal id**: it is in `?from=`/`?to=` links,
page slugs and the fare/hop data, so never renumber it. For BTS/Gold/Yellow/Pink
and Purple it is also the operator's code. MRT Blue, ARL and SRT Red use local
ids (`BL07`, `A01`, `RD04`…) that do **not** match the operators' numbering
(Tha Phra is BL01, Suvarnabhumi A1, Krung Thep Aphiwat RN01 / RW01), so those
stations carry a `displayCode` with the official code(s). Always show
`shownCode(station)` to people and search on `codeAliases(station)`, never the
id. The `official station codes` test in `tests/data.test.ts` pins every one by
name; check any new station against the operator's list. SRT Dark Red (RN) and
Light Red (RW) are separate lines that share Krung Thep Aphiwat.

## Conventions

- Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS 4,
  `lucide-react` icons, no component library. Match the surrounding comment
  style: explain *why*, especially for workarounds.
- Static export (`output: "export"`); response headers (CSP, caching) live in
  `public/_headers` — `headers()` doesn't work for a static export. If the page
  starts talking to a new origin, add it to the CSP; the e2e suite fails on
  CSP violations.
- `npm run build` uses webpack (`--webpack`) because Serwist injects a webpack
  config that conflicts with Turbopack; `next dev` uses Turbopack without the
  service worker.
- MapLibre's worker is served from `public/maplibre/` (copied on install) —
  bundlers can't resolve it from `node_modules`.
- MapLibre coordinates are `[lon, lat]`; the app's geometry helpers use
  `[lat, lon]`. Convert at GeoJSON build time.
- Upstream `timestamp`s are UTC without a `Z`; always parse via `ageMs`/
  `parseUtc`.
- `lib/i18n.ts` is a client module (`"use client"`). Server components take
  strings from `lib/i18n-strings.ts`, the hook-free table it re-exports; import
  the former into a page and the prerender fails with an undefined object.
- Station live times are decided once in `lib/arrivals-view.ts` and drawn by
  `StationEta` (card, sheet) and `StationArrivals` (station page); station
  facts go through `components/StationFacts.tsx`. Change the model or the
  component, never one surface, or the three drift apart again.
- The poller's entry module (`cloudflare/poller/src/index.ts`) may export
  only the Durable Object class and the default handler - workerd rejects
  the Worker if any other named export isn't a class/handler. `npm run
  smoke` (also in CI) boots the real Worker and catches this. The same holds
  for the site Worker's entry, `worker/index.ts` (logic lives in
  `worker/app.ts`); `e2e/paid-api.spec.ts` boots it under `wrangler dev`.
- Station-alert audio (`lib/alert-output.ts`) must work on iPhone first, then
  Android: the AudioContext is unlocked inside a tap, scheduling waits for a
  `running` context, and a closed one is replaced. Any change there must pass
  `npm run test:alert` (add a device to `e2e/alert-devices.ts`, a capability
  case to `tests/alert-output.test.ts`) and the real-phone checklist in
  `docs/operations.md`. iPhones have no Vibration API; don't "fix" that.
- **Map first.** The lines, stations and basemap get the connection before
  anything else: start new background work (polls, downloads, prefetches) from
  `whenMapPainted()` in `lib/map-ready.ts`, never at hydration. The lines must
  draw even if `line-geometry.json` doesn't arrive (`stationLineSegments()` is
  the stand-in), so don't make them wait on a second request.
- Timers in the poller must be cancellable (`deadlineAfter` in `lib/bts.ts`),
  not `AbortSignal.timeout()` — a pending timer keeps the Durable Object
  busy and billed.

## Build & test

```bash
npm install
npm run dev            # Turbopack dev server, no service worker
npm run lint           # warnings fail
npm run typecheck
npm test               # Vitest unit tests (tests/)
npm run test:e2e       # Playwright against the production build via wrangler dev
npm run test:alert     # only the station-alert phone matrix (needs: npx playwright install webkit)
npm run sim            # AI user-swarm sweep against out/ (exits 1 on major+ findings)
npm run sim:acceptance # the harness's own 5 determinism tests
npm start              # build + serve out/ the way production does
npm run check:live     # production health check
cd cloudflare/poller && npm install && npm run typecheck && npm test && npm run smoke
```

CI (`.github/workflows/ci.yml`) runs all of the above on every push/PR.
Checks run beside the browser work rather than in front of it: one job lints,
typechecks, runs the unit tests and audits, a second builds `out/` once, and
three e2e shards plus the perf job download that build and set
`E2E_PREBUILT=1` so `scripts/e2e-server.mjs` serves it instead of letting
wrangler rebuild the export per shard. The `mobile` project runs only
`mobile.spec.ts` - every other spec sets its own viewport where it matters -
and the webServer port is derived from the checkout path, so two worktrees
never share a server (a reused one from elsewhere silently tests that
worktree's build). Don't run the whole suite on this Mac; it needs a browser
and real tiles, and CI is cheaper.

## Production deployment

For completed Bangkok Transit app changes, deploy to `main` by default unless
the user specifies otherwise. Run relevant checks, integrate upstream changes,
push to `origin/main` without force, and verify the Cloudflare production build.

Deploys are Cloudflare Workers Builds on push to `main` (site from the repo
root, poller from `cloudflare/poller`). `live-check.yml` checks production
every 30 minutes.

## Swarm harness (`scripts/sim/`)

`npm run sim` boots the built `out/` export on a local static server and drives
it with several simulated riders (persona + scenario pairs in
`scripts/sim/personas.mjs`) in real headless Chromium. It exists to find bugs a
human click-through misses, without any per-user server cost.

- Checks are deterministic and named (`build.asset-hash`, `sw.no-stale`,
  `search.finds-station`, …). Each one records a finding whether it passes or
  fails; only `blocker` and `major` failures exit non-zero, by default. Use
  `--fail-on=any` to gate on everything or `--no-fail-on-findings` to never gate.
- Output goes to `sim-artifacts/<timestamp>/` (`report.json`, `findings.jsonl`,
  `report.md`, `screenshots/`), which is gitignored. `--out=DIR` picks the
  directory; `--personas=a,b` and `--seed=X` make a run reproducible.
- Acceptance criteria for the harness itself are in
  `npm run sim:acceptance` (identical finding ids for the same seed, valid
  `report.json`, a blocker exiting 1 with no flag, screenshots resolving to real
  files, and a parseable workflow). It builds nothing — run `npm run build`
  first.
- Headless Chromium has no WebGL2 by default, which makes MapLibre show the
  error boundary instead of the map. `run()` launches with
  `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`; keep
  those flags if you touch the launch options.
- `--repro` is recorded in the log only; Phase 1 does not check out the reported
  commit. The findings' `repro.command` is the runnable form.
