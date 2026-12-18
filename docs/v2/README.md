# Bangkok Transit V2 — Engineering Ledger

The single engineering ledger for V2: direction, decisions, contracts and
honest phase status. `/` is now the V2 product app; `/classic` is the classic
map kept as a noindex compatibility fallback, and `/v2` is a working noindex
alias for the root. The old station-sheet preview was removed at the root
cutover.

## Validated revision

| Field | Value |
| --- | --- |
| Branch | `v2/product` |
| Base revision | `b1c393b` (`feat: make V2 station journeys shareable`) |
| Date | 2026-12-18 |
| Status | Phase 0 done · Phase 1 research ongoing · Phase 2 root cutover complete (preview superseded) |
| Change scope | Production root cutover: `/` renders the V2 journey-first app (`components/v2/**`, route-scoped `app/v2.css`), classic map moved to `/classic` as a noindex compatibility fallback, `/v2` kept as a noindex working alias preserving deep links. Service worker precache includes the V2 root and lazy chunks; the default path makes zero Google requests. Classic fallback retains its legacy opt-in Google features when a key is present; classic place cards now pan into view when their live-arrival content grows (station cards keep MapLibre's placement and the no-map-move pick contract). Bilingual FAQ/Travel guide (`data/v2/faq.json`, lazy `HelpView`) opens from Settings and switches language with Back returning. Static-data refresh jobs added: existing monthly fares (`update-fares.yml`), new monthly OTP GTFS schedules/hop times (`update-gtfs.yml` via `refresh-gtfs.ts` with guards) and monthly OSM station details/places (`update-osm.yml` with partial/drop guards and curated Thai/alias preservation); each runs tests and commits only changed derived data. No live-data/backend changes. |
| Validation | Verified 2026-12-18 on Node 26: `npm run typecheck`, `npm run lint`, `npm test` (50 files / 435 tests), production `npm run build` (886 static pages, `/`, `/classic`, `/v2` emitted), `node scripts/v2/check-data.mjs` (exit 0, known gaps reported), full desktop Playwright suite `126 passed, 26 skipped` (V2 at `/`: `e2e/v2.spec.ts` 12/12 plus `v2-map-fallback.spec.ts`, axe, Back, deep links, `/v2` alias, zero Google requests, Help, offline lazy screens, live BTS vs non-BTS; `e2e/places.spec.ts` 5/5; legacy classic specs at `/classic` including `map-focus.spec.ts`), mobile project `25 passed`, and `PERF=1` budget (`LCP 660 ms`, `CLS 0`, `JS 237 KB`). Refresh scripts tested locally: GTFS guard rejected the current OTP feed's Blue uniform-hop placeholder regression and restored files untouched; OSM cache run is diff-free and a failed Overpass refresh left data untouched. `npm audit --omit=dev --audit-level=high` passes (one moderate dev-chain advisory via `sharp`'s `semver`). |

Re-validate after any V2 branch update and edit this table rather than adding
history. Do not mark a phase or dataset done until its check is in the repo.

## Product direction

One mobile-first, installable **PWA** for Bangkok's **10 operating rail lines
plus BRT**, built by evolving this app rather than forking it:

- A fast map, search and routing that work offline after one visit.
- Local computation for routes, fares, trip timing and station facts.
- Honest live data: a reading is always labelled with its age; an outage is
  named; a timetable or last-known reading beats an invented countdown.
- Verified rider facts — exits, facilities/accessibility, fares, schedules and
  (where a real source exists) service advisories — with missing data shown as
  missing, never guessed.
- Running cost that does not grow with users.

Research and data work come before implementation: no UI feature ships on
unverified or unlicensed data.

## Architecture decisions (V2)

| Decision | Rule |
| --- | --- |
| **PWA-first** | The installable web app is the product. No native app or app-store wrapper in V2. Must remain usable on iPhone Safari/standalone and Android Chrome, with accessible fallback views. |
| **One MapLibre map** | One MapLibre GL map with OpenFreeMap tiles, cached on device. All map rendering decisions stay in provider-neutral modules (`lib/map-data.ts`, `components/map-cards.tsx`, etc.) so there is exactly one map implementation. |
| **No Google runtime APIs on the default path** | V2 (`/` and `/v2`) makes zero Google requests on any path and needs no Google key: place search uses only the bundled local index and access walks are straight-line estimates. The legacy opt-in Google map, Google Places search and walking-geometry call remain only on the `/classic` compatibility fallback when a build has a key; they are not extended, not linked from the default flow, and the CSP Google origins remain only because `/classic` is still shipped. Removing `/classic` must remove those origins too. |
| **Static Next export + local computation** | `output: "export"`; routing, fares, search, station facts and data lookups are bundled static data computed in the browser. No API routes, no SSR, no per-user server work. |
| **Existing Cloudflare / Durable Object / relay only** | The poller, R2/CDN live document and Thai relay stay as they are. New live sources, if ever found, go through the same single-poller pattern — never direct browser or per-user calls to an upstream. |
| **No new database** | No server database or new stateful service. Readings stay in the existing Durable Object + R2 live document; rider preferences stay on-device (`localStorage` / IndexedDB as today). |
| **Cost and load invariant** | Any V2 feature must keep page views static, live data one CDN-cached file, and upstream load constant. New data ships in the static bundle (lazy chunks, after map paint) or the existing CDN. |

## Offline contract

- After one online visit, the V2 root (`/`), its hashed first-load chunks and
  its lazy view chunks (Plan, Route Detail, Active Journey, Explore, Saved,
  Settings, Travel guide) are precached by the service worker, along with the
  route/station/fare data, search index and bundled places. Routing, search,
  fares, saved state and lazy screens keep working with no network. The
  classic fallback `/classic`, `/v2` and the content indexes are precached too;
  `/classic` keeps its one-time background map warm-up and "Download the map
  for offline use now".
- OpenFreeMap vector tiles are cached on-device through the service worker
  (`CacheFirst`, 3,000 entries, 90 days) as they are requested; style JSON and
  TileJSON revalidate through a separate small `NetworkFirst` metadata cache.
  V2 Explore falls back to its plain rail network and Network view when tiles
  or the basemap style are unavailable. There is no PMTiles offline package or
  download/verify UI yet — do not claim one, and note that Explore tiles are
  cached only after they are requested.
- Only live arrivals (and any future live feed) need the network. Offline is
  labelled "Offline", last-known readings keep their real age, past one hour
  countdowns stop and the timetable answers, past six hours readings are
  dropped. `arrivals.json` is never cached by the service worker
  (`NetworkOnly`).
- A new V2 data file must be either precached or fetched through an existing
  cached static asset path and must state its offline degradation. Per-user
  fetches, uncached critical-path requests and new third-party origins are
  disallowed (and CSP changes require the e2e suite). Do not add Google
  runtime calls or a Google key requirement to the default path.
- New background work starts behind `whenMapPainted()` (classic map) or after
  the rider chooses the lazy Explore map; new large data loads must be lazy
  chunks but still reach the precache manifest so offline keeps working.
  Updates stay offered, not forced; stale caches are cleaned by revision.

## Data provenance rules

- Every dataset that ships or is researched is listed in
  [`data/v2/sources.json`](../../data/v2/sources.json) with provider, URL (only
  when verified), licence, coverage, acquisition, freshness and verification
  status. No entry without a licence field; unknown licence is written as
  `unverified`/`unavailable` with notes, not left blank.
- `verification` is one of `verified`, `partial`, `unverified`, `unavailable`.
  Unverified or partial data must not be presented to riders as confirmed; it
  is either omitted, marked partial, or shown as unavailable.
- Never invent station codes, exits, facilities, fares or schedules. Station
  `code` is a stable internal id and is never renumbered; official codes are
  shown via `displayCode`/`shownCode`.
- Licences: keep attribution for OTP Namtang GTFS (CC-BY 4.0) and
  OpenStreetMap (ODbL 1.0). Do not redistribute raw BTS upstream payloads,
  operator page content or anything from the official THE SKYTRAINs app
  (research/verification only; no scraping or redistribution).
- Data is refreshed by scripts with guards and tests (e.g. monthly fares CI),
  never at runtime for each user. A broken source leaves committed data
  untouched.

## Migration and release rules

- The root cutover is done: `/` is V2, `/classic` is the noindex classic
  compatibility fallback and `/v2` is a noindex alias for `/`. Documentation,
  operations and tests must refer to `/` for the default app and `/classic`
  for the fallback. Do not link `/v2` as a separate product or add it to the
  sitemap.
- The old station-sheet preview (`StationSheet`, `PreviewBadge`, the
  `HomeClient variant` branch) is retired. Classic `HomeClient` remains for
  `/classic` only.
- New data is additive under `data/v2/` or a new file first. Promoting it to
  runtime `data/*.json` requires: manifest entry, licence check, a build script
  or documented manual source, tests (including `tests/data.test.ts`), and an
  offline/size review. Existing files are not restructured in place.
- Existing guarantees stay green: `lint`, `typecheck`, unit tests, offline and
  e2e suites, accessibility (WCAG 2.2 AA target) and the performance budget.
  No new origin without CSP update and e2e proof; no new API route or Worker
  route for page data.
- Client state (`localStorage`/IndexedDB) changes are parsed defensively so a
  V2 deploy never breaks saved settings, cached readings or queued reports.
- Releases use the existing Workers Builds on push to `main` and Cloudflare
  rollback; there is no database migration to run. The classic fallback may be
  retired in a later announced change, together with its legacy Google opt-ins,
  classic-only chunks and the corresponding CSP origins; until then it stays
  reachable at `/classic`.

## Phase checklist

| Phase | Status | Evidence / what is true now | Next |
| --- | --- | --- | --- |
| **Phase 0 — Foundations** | **Done** | Existing app is a static PWA with MapLibre, routing, local fares, offline support and BTS live data via the Durable Object + Thai relay. V2 ledger, source inventory, manifest, checker and tests added. | Keep invariants green while V2 work lands. |
| **Phase 1 — Research** | **Ongoing** | Source inventory covers all 10 rail lines + BRT across identity/geometry, schedules, fares, exits/facilities/accessibility, advisories and live arrivals; licences and gaps recorded. A bilingual passenger FAQ (`data/v2/faq.json`, 6 source-cited items) explains core times/fares/offline behaviour, but it is not an exhaustive operator-policy manual. Gaps: BRT absent; exits only on 89/192 rail stations (103 missing); no facilities/accessibility data; no advisory feed; 5 fare systems unverified (BTS non-Gold, Yellow, Pink, ARL, Purple); Yellow/Pink hop times are placeholders; live arrivals BTS only; no PMTiles/offline map package. | Verify fares against operator tables; fill exits from operator pages; run the official-app/emulator verification protocol for facilities/accessibility; research BRT sources and any live/advisory feeds without inventing endpoints; expand FAQ/operator policy coverage only from verified sources; build a verified PMTiles offline package before claiming one. |
| **Phase 2 — Implementation** | **In progress (root cutover done)** | `/` is the V2 app: journey-first Home, station/bundled-place search, material alternatives, schematic route steps, persistent active journey, Saved, Explore (lazy single MapLibre map with all lines/stations, theme/language support, station card and offline-safe Network fallback; MapLibre not loaded on Home), Settings (theme/language/units, delete only `bts:v2:*` data after confirmation, link to `/classic`) and Travel guide (`HelpView`). BTS station cards read the existing shared live document through the same freshness/service model, label live vs last-known, and non-BTS lines state that no live data exists. Non-Home views are code-split and, together with the root page and CSS, precached by the service worker; after one online visit `/` opens offline and lazy screens (Settings, Saved, Help, Plan etc.) load offline. Station journeys are shareable through `?from=CEN&to=E4` and reopen the comparison screen; `/v2` preserves the same deep links as a noindex alias; starting a journey keeps it device-local and returns Home to the resume card. The classic map is at `/classic` (noindex compatibility fallback) and the old station-sheet preview was removed. The default path makes zero Google requests; classic retains legacy opt-in Google features only at `/classic`. Shared pure modules cover route alternatives and step progress; versioned `lib/v2` storage survives corrupt data and expires journeys after 6h. | Wire offline package download/verify UI when a verified PMTiles asset exists; verify PMTiles/map offline after first load; continue verified data (fares/exits/facilities/schedules/advisories); expand V2 E2E where gaps remain; decide when to retire the `/classic` fallback and its classic-only CSP origins. |

## Files

- [`docs/v2/data-sources.md`](data-sources.md) — practical source inventory,
  licences, acquisition/maintenance and official-app research plan.
- [`data/v2/sources.json`](../../data/v2/sources.json) — machine-readable
  manifest.
- [`scripts/v2/check-data.mjs`](../../scripts/v2/check-data.mjs) — manifest
  validation and gap report.
- [`tests/v2-data.test.ts`](../../tests/v2-data.test.ts) — manifest and local
  dataset guards.
- [`data/v2/faq.json`](../../data/v2/faq.json), [`components/v2/HelpView.tsx`](../../components/v2/HelpView.tsx)
  and [`tests/v2-faq.test.ts`](../../tests/v2-faq.test.ts), [`tests/v2-help-view.test.ts`](../../tests/v2-help-view.test.ts)
  — bilingual in-app travel guide and its guards.
