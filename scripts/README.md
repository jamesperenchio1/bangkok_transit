# scripts/

| Script | When it runs | What it does |
| --- | --- | --- |
| `copy-maplibre-worker.mjs` | every `npm install` (postinstall) | Copies MapLibre's worker into `public/maplibre/` — bundlers can't resolve it from `node_modules`. |
| `check-live.mjs` | `npm run check:live`, and every 30 min in GitHub Actions | Health check of production: site headers, the live document's CORS/caching headers, data freshness, upstream status. |
| `build-icons.mjs` | by hand, after editing `public/icons/icon.svg` | Renders the PWA/Apple icons with Playwright's Chromium. |
| `fetch-transit-network.ts` | by hand, when a line or station opens | Downloads station points and line geometry from BMA's public ArcGIS service into `data/raw/`. |
| `scrape-fares.ts` | monthly, by `.github/workflows/update-fares.yml` (commits to `main`) | Rebuilds `data/fares.json`: station-to-station fares for BTS (incl. Gold), MRT Purple/Yellow/Pink and the Airport Rail Link from the Namtang GTFS feed (OTP, CC-BY 4.0), the SRT Red Line matrix from srtet.co.th, and MRT Blue by stations travelled from the Royal Gazette table (the feed still has the pre-July-2026 Blue fares). Gold is overridden to the announced flat 17 baht (the feed still has 16). Fails without writing if a source is empty/unparseable, a system loses over 10% of its pairs, or any fare moves over 30%. `--gtfs-dir=DIR` reuses an unzipped feed. |
| `refresh-gtfs.ts` | monthly, by `.github/workflows/update-gtfs.yml` (commits to `main`); `--gtfs-zip=FILE` reuses a local archive | Downloads OTP's Namtang GTFS once, unpacks it, runs both schedule builders against the same feed, and restores both output files if either builder or a guard fails. `gtfs-guards.ts` rejects an older feed version, a measured line collapsing to uniform placeholder hops, or >25% of measured hops shifting by >50%; tests must pass before the workflow commits. |
| `build-hop-times.ts` | monthly via `refresh-gtfs.ts`, or by hand with a local unzipped feed | Turns OTP's Namtang GTFS feed into `data/hop-times.json`, the scheduled minutes between adjacent stations the router uses. Matches feed stops to our station codes by coordinates and fails on anything ambiguous. Credit OTP (CC-BY 4.0). |
| `build-line-geometry.ts` | by hand, after a fetch | Turns `data/raw/bma-lines.geojson` into `public/line-geometry.json` (the curved track the map draws). Reproducible: re-running it on the committed raw data produces an identical file. |
| `fetch-station-details.ts` | monthly, by `.github/workflows/update-osm.yml` (commits to `main`), or by hand when OSM gains entrances or places | One Overpass query for greater Bangkok (cached in `data/raw/osm-bangkok-pois.json`) derives station `exits`/`landmark` and `data/places.json`. Exit numbers come only from OSM `ref`/numeric names; unnamed entrances are labelled `Entrance A/B`. Guards reject partial Overpass answers (including a >15% cache drop) and large drops in exits/landmarks/places; curated Thai names and search aliases survive refreshes. Source: OpenStreetMap contributors, ODbL 1.0. |
| `build-service-hours.ts` | monthly via `refresh-gtfs.ts`, or by hand when OTP publishes a new GTFS feed | Downloads the Namtang GTFS (CC-BY 4.0) to the OS temp dir and measures first/last departures and median headways per line at each line's busiest terminal, writing `data/service-hours.json`. `--gtfs-zip=FILE` reuses an existing download; `generatedAt` is preserved when nothing else changed. |

Run the TypeScript ones with `node --experimental-strip-types scripts/<name>.ts`.

## One-time migration scripts

`build-stations.ts`, `fill-english-names.ts` and `finalize-stations.ts` are the
history of how `data/stations.json` was first assembled from the BMA data (the
GIS source has Thai names only, tags Siam with one of its two lines, includes
under-construction Orange Line stations, and so on — each script's header has
the details). They edit `data/stations.json` in place and are **not
idempotent**; don't re-run them.

Today `data/stations.json`, `data/line-sequences.json` and
`data/interchanges.json` are maintained by hand and protected by
`tests/data.test.ts`. To add a station or line:

1. Add the station to `data/stations.json` with real `lat`/`lon` and both names.
2. Put its code in the right place in that line's segment in
   `data/line-sequences.json` (a branch is another segment that shares a
   station with the line; see the Pink and SRT Red entries).
3. If it's a walkable interchange with another line's separate station, add
   the pair to `data/interchanges.json`.
4. If it opened with new track, re-run the fetch and `build-line-geometry.ts`, then `npm test`: `tests/line-geometry.test.ts` fails if the new track leaves a station off its line or two neighbouring stations unconnected (the build keeps BMA's pieces unstitched, so that test is the only guard).
5. `npm test` — the data tests catch unknown codes, stations missing from
   their line, implausible hops and nearby stations missing an interchange.
