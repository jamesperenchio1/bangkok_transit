# Bangkok Transit V2 — Engineering Ledger

The single engineering ledger for V2: direction, decisions, contracts and
honest phase status. (The existing `/v2` URL is a station-sheet preview under
`app/v2/`; this directory is the separate V2 programme.)

## Validated revision

| Field | Value |
| --- | --- |
| Branch | `v2/product` |
| Base revision | `90c116c` (`fix: keep place privacy and improve bilingual search`) |
| Date | 2026-12-16 |
| Status | Phase 0 done · Phase 1 research ongoing · Phase 2 preview shell in progress |
| Change scope | V2 data/research foundation plus the separate `/v2` preview, shared local planning modules and local-only saved state. Classic `/` behaviour is unchanged. No live-data or backend changes. |
| Validation | `npm run typecheck`, `npm run lint`, production `npm run build` (885 pages, `/v2` emitted); 76 targeted Vitest tests; `e2e/v2.spec.ts` 10/10 desktop (journey flow, axe on Home/plan/active, browser Back through detail → plan → home, shareable station URLs reopening the planner, explicit geolocation, Explore map/network + station card, basemap failure fallback, BTS live card vs non-BTS honesty, offline reload after one visit and lazy Settings, Settings delete-saved-data isolation); `/v2` axe scans returned no violations. Visual smoke at 390×844 and 1280×900. `node scripts/v2/check-data.mjs` reports the known data gaps. |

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
| **No Google runtime APIs** | V2 makes zero Google requests on any path and needs no Google key. The legacy opt-in Google map, Google Places search and walking-geometry call in the classic UI are not extended and are retired at cutover. |
| **Static Next export + local computation** | `output: "export"`; routing, fares, search, station facts and data lookups are bundled static data computed in the browser. No API routes, no SSR, no per-user server work. |
| **Existing Cloudflare / Durable Object / relay only** | The poller, R2/CDN live document and Thai relay stay as they are. New live sources, if ever found, go through the same single-poller pattern — never direct browser or per-user calls to an upstream. |
| **No new database** | No server database or new stateful service. Readings stay in the existing Durable Object + R2 live document; rider preferences stay on-device (`localStorage` / IndexedDB as today). |
| **Cost and load invariant** | Any V2 feature must keep page views static, live data one CDN-cached file, and upstream load constant. New data ships in the static bundle (lazy chunks, after map paint) or the existing CDN. |

## Offline contract

- After one visit, the app shell, route/station/fare data, search index, offline
  map tiles (sized to connection) and required map assets are cached on-device.
  Routing, search, fares, station facts and the map keep working with no
  network.
- Only live arrivals (and any future live feed) need the network. Offline is
  labelled "Offline", last-known readings keep their real age, past one hour
  countdowns stop and the timetable answers, past six hours readings are
  dropped. `arrivals.json` is never cached by the service worker.
- A new V2 data file must be either precached or fetched through an existing
  cached static asset path and must state its offline degradation. Per-user
  fetches, uncached critical-path requests and new third-party origins are
  disallowed (and CSP changes require the e2e suite).
- New background work starts behind `whenMapPainted()`, and new large data
  loads must be lazy chunks. Updates stay offered, not forced; stale caches are
  cleaned by revision.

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

- The classic `/` stays the default until V2 reaches parity and a cutover is
  explicitly decided; `/v2` preview behaviour stays intact meanwhile.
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
  rollback; there is no database migration to run. Retire the classic Google
  opt-ins and `/v2` preview only as part of an announced cutover, with docs and
  operations updated together.

## Phase checklist

| Phase | Status | Evidence / what is true now | Next |
| --- | --- | --- | --- |
| **Phase 0 — Foundations** | **Done** | Existing app is a static PWA with MapLibre, routing, local fares, offline support and BTS live data via the Durable Object + Thai relay. V2 ledger, source inventory, manifest, checker and tests added. | Keep invariants green while V2 work lands. |
| **Phase 1 — Research** | **Ongoing** | Source inventory covers all 10 rail lines + BRT across identity/geometry, schedules, fares, exits/facilities/accessibility, advisories and live arrivals; licences and gaps recorded. Gaps: BRT absent; exits 89/192 rail stations; no facilities/accessibility data; no advisory feed; 5 fare systems unverified; Yellow/Pink hop times are placeholders; live arrivals BTS only. | Verify fares against operator tables; fill exits from operator pages; run the official-app/emulator verification protocol for facilities/accessibility; research BRT sources and any live/advisory feeds without inventing endpoints. |
| **Phase 2 — Implementation** | **In progress** | V2 preview at `/v2`: journey-first Home, station/place search, material alternatives, schematic route steps, persistent active journey, Saved, Explore and Settings. Explore has a lazy-loaded single MapLibre map with all lines/stations, theme/language support, station card and an offline-safe Network fallback; MapLibre is not loaded on Home. Settings can delete only `bts:v2:*` saved data after confirmation, leaving unrelated local data untouched. BTS station cards read the existing shared live document through the same freshness/service model as the classic app, label live vs last-known, and non-BTS lines state that no live data exists. Non-Home views are code-split and load on demand, cutting the `/v2` initial page chunk from ~106 KB to ~69 KB. After one online visit the bounded service-worker runtime cache opens `/v2` offline and still loads lazy screens. Station journeys are shareable through `?from=CEN&to=E4` and reopen the comparison screen; starting a journey keeps it device-local and returns Home to the resume card. Classic `/` unchanged. Shared pure modules cover route alternatives and step progress; versioned `lib/v2` storage survives corrupt data and expires journeys after 6h. | Wire offline package download/verify UI when the PMTiles asset exists, verify PMTiles/map offline after first load, continue verified data (fares/exits/facilities/schedules), broader V2 E2E and cutover checks. |

## Files

- [`docs/v2/data-sources.md`](data-sources.md) — practical source inventory,
  licences, acquisition/maintenance and official-app research plan.
- [`data/v2/sources.json`](../../data/v2/sources.json) — machine-readable
  manifest.
- [`scripts/v2/check-data.mjs`](../../scripts/v2/check-data.mjs) — manifest
  validation and gap report.
- [`tests/v2-data.test.ts`](../../tests/v2-data.test.ts) — manifest and local
  dataset guards.
