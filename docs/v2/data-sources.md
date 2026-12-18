# V2 Data Sources

Practical inventory for the 10 operating rail lines — BTS Sukhumvit, Silom and
Gold; MRT Blue, Purple, Yellow and Pink; Airport Rail Link; SRT Dark Red and
Light Red — plus **Bangkok BRT**. The machine-readable form is
[`data/v2/sources.json`](../../data/v2/sources.json); run
`node scripts/v2/check-data.mjs` for current gaps.

Status labels used in the manifest: `verified` (checked against its primary
source and tested), `partial` (real but incomplete or partly corroborated),
`unverified` (candidate source, nothing extracted yet), `unavailable` (no
source in the repo). This inventory was checked against repository evidence on
2026-12-16. URLs below are only those already recorded in this repo — no new
endpoints are invented here.

## Sources we have evidence for

| Manifest id | Source | Licence | What it covers | How it gets in |
| --- | --- | --- | --- | --- |
| `otp-namtang-gtfs` | OTP Namtang national GTFS feed — [download](https://namtang-api.otp.go.th/download/namtang-gtfs.zip), [opendata](https://namtang-api.otp.go.th/opendata) | CC-BY 4.0, attribution required | Static schedules/headways, hop times and fare matrices for the 10 rail lines | `scripts/build-hop-times.ts`, `scripts/build-service-hours.ts`, `scripts/scrape-fares.ts`; zip not committed |
| `bma-cityplan-gis` | BMA City Planning GIS — [ArcGIS MapServer](https://cityplangis.bangkok.go.th/arcgis/rest/services/bma/Basemap/MapServer) | Unverified — public service, no explicit open licence recorded | Station points and rail line geometry (raw snapshot includes future features) | `scripts/fetch-transit-network.ts` → `data/raw/`, `scripts/build-line-geometry.ts` |
| `osm-overpass` | OpenStreetMap via [Overpass API](https://overpass-api.de/api/interpreter); [copyright](https://www.openstreetmap.org/copyright) | ODbL 1.0, attribution + share-alike | Mapped station entrances/exits (89/192 stations), landmarks (104/192), places index | `scripts/fetch-station-details.ts`, cached in `data/raw/osm-bangkok-pois.json` |
| `bts-live-arrivals` | BTS live upstream `www.ebm.co.th/mobapi-routemap`, called only through `server/relay` | No public reuse licence (private API) | Live arrivals for 60 BTS Sukhumvit/Silom stations | `cloudflare/poller` Durable Object → R2/CDN `arrivals.json` |
| `bts-published-timetable` | Same BTS host, plain timetable endpoints used by `lib/bts-schedule.ts` | No public reuse licence (private API) | Per-station BTS Sukhumvit/Silom frequency bands + first/last trains | `cloudflare/poller`, daily TTL, embedded under `schedule` in the live document |
| `srtet-red-fares` | SRTET — [fare information](https://www.srtet.co.th/th/fare-information) | Operator-published; no open licence | SRT Red adult fare matrix (78 pairs), oracle | `scripts/scrape-fares.ts` monthly; `data/fare-oracle/srt-red-adult.json` |
| `mrt-blue-fare-table` | Royal Gazette table via [Thai PBS Verify](https://www.thaipbs.or.th/verify/en/content/13302) | News reproduction; facts only | MRT Blue fares by stations travelled (17–44 baht, effective 2026-07-03) | Encoded in `scripts/scrape-fares.ts`; pinned by `tests/fares.test.ts` |
| `mrta-fare-policy` | MRTA — [ticket information](https://www.mrta.co.th/en/ticket-transaction) | Operator-published; no open licence | Purple/Blue entry-fee rule; Purple fare policy | Manual review into `data/fare-rules.json`; Purple table still from GTFS |
| `ebm-emv-terms` | EBM — [EMV terms](https://ebm.co.th/en/ticket-emv/) | Operator-published; no open licence | Blue → Yellow transfer discount at Lat Phrao | Manual review into `data/fare-rules.json` (read 2026-11-13) |
| `nbm-emv-terms` | NBM — [EMV terms](https://nbm.co.th/en/ticket-emv/) | Operator-published; no open licence | Purple → Pink transfer discount at Nonthaburi Civic Center | Manual review into `data/fare-rules.json` (read 2026-11-13) |
| `bts-official-site` | BTS official site — [bts.co.th](https://www.bts.co.th) | Operator-published; no open licence | Candidate for BTS exits, facilities, accessibility, notices | Manual review only; nothing extracted yet |
| `the-skytrains-app` | Official **THE SKYTRAINs** app | Proprietary, all rights reserved | Research/verification only: BTS exits, facilities, fares, hours, notices | Manual Android-emulator walkthrough only; no scraping or redistribution |
| `other-lines-live-and-advisories` | MRT/ARL/SRT/BRT live feeds and advisories | Unavailable | None verified | Gap — do not invent endpoints |
| `brt-network` | Bangkok BRT identity, geometry, schedules, fares, facts | Unavailable | None in repo | Gap — source and licence research pending |

## Coverage by line and domain

Legend: ✓ verified in repo · ~ partial/unverified · — none.

| Line | Stations | Identity & geometry | Schedules | Fares | Exits (with/total) | Facilities & accessibility | Advisories | Live arrivals |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTS Sukhumvit | 47 | ✓ BMA/OSM | ✓ hours + BTS station timetable | ~ pair table from GTFS | 29/47 | — | — | ✓ upstream via relay |
| BTS Silom | 14 | ✓ BMA/OSM | ✓ hours + BTS station timetable | ~ pair table from GTFS | 13/14 | — | — | ✓ upstream via relay |
| BTS Gold | 3 | ✓ BMA/OSM | ✓ hours (GTFS) | ~ BTS table; flat 17 baht override | 1/3 | — | — | — |
| MRT Blue | 38 | ✓ BMA/OSM | ✓ hours + hop times | ✓ Royal Gazette table | 32/38 | — | — | — |
| MRT Purple | 16 | ✓ BMA/OSM | ✓ hours + hop times | ~ matrix unverified; entry rule reported | 2/16 | — | — | — |
| MRT Yellow | 23 | ✓ BMA/OSM | ~ hours only; GTFS hop times placeholders | ~ pair table from GTFS | 1/23 | — | — | — |
| MRT Pink | 32 | ✓ BMA/OSM | ~ hours only; GTFS hop times placeholders | ~ pair table from GTFS | 4/32 | — | — | — |
| Airport Rail Link | 8 | ✓ BMA/OSM | ✓ hours + hop times | ~ pair table from GTFS | 7/8 | — | — | — |
| SRT Dark Red | 10 | ✓ BMA/OSM | ✓ hours + hop times | ✓ SRTET matrix (oracle) | 2/10 | — | — | — |
| SRT Light Red | 4 | ✓ BMA/OSM | ✓ hours + hop times | ✓ SRTET matrix (oracle) | 0/4 | — | — | — |
| BRT | — | — | — | — | — | — | — | — |

Station counts are per line (interchange stations appear on each line); the
network totals 192 stations and 16 walking interchanges. Live arrivals cover 60
distinct BTS Sukhumvit/Silom stations.

### Domain notes and gaps

- **Identity & geometry** — `data/stations.json`, `data/line-sequences.json`,
  `data/interchanges.json` are hand-maintained and tested by
  `tests/data.test.ts`; track curves come from BMA GIS
  (`public/line-geometry.json`). Internal station codes are stable ids; MRT,
  ARL and SRT stations carry `displayCode` for official codes. BRT has no
  identity or geometry yet.
- **Schedules** — `data/service-hours.json` (GTFS feed 20261125) has
  first/last and headway bands for all 10 rail lines; BTS Sukhumvit/Silom
  first/last use the operator's published bounds because the feed's frequency
  windows start at 06:00. `data/hop-times.json` (feed 20261111) has measured
  running times for 8 lines; Yellow and Pink GTFS times are placeholders, so
  the router uses a distance/speed formula there. Per-station weekday/holiday
  bands exist only for BTS (poller). No BRT schedule.
- **Fares** — `data/fares.json` has 7 systems (BTS incl. Gold; MRT Blue,
  Purple, Yellow, Pink; ARL; SRT Red). Verified against primary tables: SRT Red
  (all 78 pairs), MRT Blue (Royal Gazette table), Gold flat 17 baht override,
  and the EBM/NBM transfer terms. **Unverified:** BTS (non-Gold), Yellow, Pink
  and ARL pair tables from OTP GTFS; the Purple per-station matrix (published
  only as an image in the Royal Gazette; lowest fare 16 vs regulation 14).
  Rules in `data/fare-rules.json`: Blue↔Purple entry-once is `reported`;
  Purple+Red 40-baht day cap ended 2026-11-30; Pink→Purple and the 2027 joint
  ticket are disabled/unverified. No BRT fares.
- **Exits, facilities, accessibility** — exits/landmarks come from OSM only
  where entrances are mapped; the `data/station-exits.json` manual overlay is
  currently empty (`{}`). 103 of 192 stations lack exits, concentrated on
  Yellow (22), Pink (28), Purple (14), SRT Light Red (4), SRT Dark Red (8),
  Gold (2), Sukhumvit (18), Blue (6), ARL (1), Silom (1). There is **no**
  facilities or accessibility dataset for any line.
- **Service advisories** — no source exists for any line. The only related
  signal is the BTS live `near_end_of_service` flag. Real advisories need a
  verified official channel; none is currently recorded.
- **Live arrivals** — only BTS Sukhumvit/Silom have a live feed (single
  Durable Object poller through the Thai relay, one CDN-cached document).
  MRT, ARL, SRT and BRT have no verified public realtime endpoint (checked
  December 2026; Namtang offers static GTFS only).

## Licensing cautions

- **OTP Namtang GTFS (CC-BY 4.0)** — keep attribution in derived data and
  docs; derived files can ship, the zip does not.
- **OpenStreetMap (ODbL 1.0)** — attribute "© OpenStreetMap contributors";
  derived databases carry share-alike obligations. Check before combining with
  non-ODbL data.
- **BMA GIS** — public service but no licence recorded; treat raw layers as
  internal until terms are confirmed.
- **Operator pages and fare tables** — facts are used, page content/images are
  not bulk-copied; no open licence is assumed.
- **BTS upstream API** — private, undocumented, no reuse licence; only the
  central poller through the relay may call it. Never add per-user calls,
  publish raw payloads or hard-code endpoints outside `lib/upstream-relay.ts`.
- **Official THE SKYTRAINs app** — proprietary, research/verification only:
  no scraping, automated extraction, reverse engineering or redistribution;
  never commit app content, assets or screenshots as data.

## Acquisition and maintenance strategy

1. **Static snapshots, never runtime fetches.** Each source is pulled by a
   script into committed derived JSON; the app reads only bundled/CDN data.
2. **Refresh triggers (static, never runtime):** the monthly
   `.github/workflows/update-fares.yml` job rebuilds fares (guards + tests,
   commits only changed `data/fares.json`). `.github/workflows/update-gtfs.yml`
   runs `scripts/refresh-gtfs.ts` monthly against one OTP feed download and
   commits `hop-times.json`/`service-hours.json` only when feed-version,
   placeholder-collapse and >50% hop-shift guards pass and `npm test` is
   green. `.github/workflows/update-osm.yml` runs
   `scripts/fetch-station-details.ts --refresh` monthly with partial-response
   and drop guards; curated Thai names/aliases survive. New line or station →
   BMA raw fetch + geometry build + hand edits + `npm test` (manual because
   new layers need station/sequence review). Operator terms/fares change →
   monthly/manual audit and fare-oracle update. Verified operator-page exits,
   facilities/accessibility, BRT and advisories still need source/licence
   verification before any refresh job is added; there is no official
   machine-readable source recorded for them yet.
3. **Adding a source:** confirm licence/terms → add manifest entry with honest
   verification → write acquisition script with validation guards → derive
   small committed data → add tests → update this doc and `check-data` output.
4. **Gap closure order:** verified fares (BTS/Yellow/Pink/ARL/Purple) → exits
   via operator station pages into `data/station-exits.json` → facilities and
   accessibility → BRT identity/schedule/fares → advisories/live research only
   where a real official source exists.
5. **Never** scrape the official app, bypass access controls, invent an
   endpoint or ship a guessed fact to fill a gap.

## Official-app and Android-emulator research plan

Status as of 2026-12-16: **not yet performed** (Phase 1 research ongoing). Use
the official **THE SKYTRAINs** app only as a manual verification aid for BTS
data that OSM and operator web pages do not cover well (exits, facilities,
accessibility, ticket rules, hours, notices).

**Guardrails:** install only the official app from its official store listing
on an Android emulator (Android Studio AVD or equivalent, isolated profile);
do not use modified APKs, traffic interception, certificate pinning bypass or
automation against the app; do not scrape, bulk-extract or commit app content,
assets or screenshots; observations are recorded as facts with app version and
date, not copied content.

**Procedure:**

1. Record app version, emulator/device profile, date and the exact screen path
   for each observation.
2. Walk each BTS line station by station and capture a simple log row:
   line, internal station code, field (exit / facility / accessibility / fare
   / hours / notice), observed value, app version + date, corroborating source
   (operator page, station sign, GTFS), confidence.
3. Compare against `data/stations.json`, `data/station-exits.json`,
   `data/fares.json`, `data/fare-rules.json` and `data/service-hours.json`;
   list mismatches as research tasks in this folder or the issue tracker.
4. Corroborate before promotion: an app observation alone stays marked
   `unverified` in the research log. Only a fact checked against an operator
   page, a published table or an on-site/photo survey is promoted into runtime
   data, with its source note and a manifest update (`bts-official-site` /
   `the-skytrains-app` verification stays honest about what corroborates it).
5. Keep output small: a reviewed overlay (like `data/station-exits.json`),
   not an export of the app.

**Exit criteria for one research round:** every one of the 10 rail lines plus
BRT has a disposition for each domain — source acquired, extracted and
verified, or explicitly `unavailable` — with licence notes updated in
`data/v2/sources.json` and `node scripts/v2/check-data.mjs` reflecting the new
state.
