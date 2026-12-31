# Architecture

## Goals

1. Live BTS arrivals and network-wide routing on a phone, instantly.
2. **Running cost that doesn't grow with users** — and is $0 at any realistic traffic.
3. Degrade honestly: old data is labelled as old, an outage is called an outage.

## The constraint that shapes everything

Live arrivals come from the API behind www.bts.co.th — `www.ebm.co.th/mobapi-routemap`, the official BTS website's own feed. The third-party host we used before (`bts-api.topmile.com`) began answering `403 {"error":"forbidden"}` on every data path on 2026-11-30 (its `/health` still says ok), so the poller reproduces the BTS site's own request instead — see `lib/bts-tta.ts`.

On 2026-12-12 the origin itself started answering a bare `403` to every caller outside Thailand (Cloudflare's `apac` colo included) while still serving Thai lines normally — the API was never down, the network was. A Worker cannot change its egress, so the poller now calls a one-file relay on the home server in Bangkok (`server/relay/`, published over Tailscale Funnel as `ubuntu-server.tailbf681c.ts.net`) which forwards the identical request. The Durable Object is still the only caller and the only publisher; only the last hop moved, and the relay costs nothing per user.

- **Encrypted request** — the JSON body is AES-256-GCM and the key+IV travel RSA-encrypted (PKCS#1 v1.5) in an `Authkey` header. Workers' WebCrypto has no PKCS#1 v1.5, so that block is padded and exponentiated by hand with `BigInt`; AES-GCM uses `crypto.subtle`.
- **One request per station** — no batch endpoint (60 BTS Sukhumvit/Silom codes).
- **Coverage is BTS Sukhumvit + Silom** — the other lines have no live feed; a code outside coverage returns `IsSuccess: false`.
- **Quirks** — departed trains still appear with a negative ETA and `time_come: "--"` (dropped on the way in); ETAs are fractional minutes (`time_come_double`); an empty platform list means "nothing coming", not "not running".
- **No SLA** — it is someone else's private API. If the key rotates, every call fails with `ErrCode != 0` and the poller publishes `status.state = "down"` rather than invented times.

### When the feed has nothing to say

Between trains, before the first one, or while the feed is down, a card would be blank. BTS also publishes its timetable on the same host (`lib/bts-schedule.ts`): service frequency per band and the first/last train per station, as two plain POSTs per station. The poller fetches eight stations per alarm (a day's worth of TTL, one retry an hour after a failure) and publishes the result as `schedule` in the shared document; the station card shows `Scheduled every 6.5 min` inside a service band and `First train 05:27 · last 00:04` outside one. It is a published timetable, never a guessed departure — so a dead realtime feed still answers honestly instead of silently.

So the browser can't talk to it, and nothing per-user may talk to it either: per-user polling would multiply upstream load (and our bill) by the number of riders, and hammer a private API we don't own.

## Data flow

```
cron * * * * *  ──► Worker.scheduled() ──► ArrivalsPoller.ensureRunning()   (watchdog)
                                                │ re-arms the alarm if none is set
                                                ▼
                     ArrivalsPoller.alarm()  ── every 90 s while trains run (silent 01:15–04:45; backoff when down)
                       1. pick the 31 stalest of 60 stations (3 while the upstream is down)
                       2. fetch them, 6 at a time, within a 9.5 s budget; stop at the first 429
                          └─► relay on a Thai line ──► www.ebm.co.th   (the origin 403s non-Thai IPs)
                       3. merge with previous readings (failures keep their last reading)
                       4. update upstream health (ok / degraded / down + outage history)
                       5. write arrivals.json to R2 — unless nothing a client reads changed
                                                │
                                                ▼
                     R2 bucket "bts-live" ── custom domain live.bangkok-transit.com
                                                │  Cache-Control: max-age=0, s-maxage=10
                                                ▼        (2 while filling, 30 while down)
                                     Cloudflare CDN (one cached copy per edge)
                                                │
                                                ▼
                     every browser: fetch every 15 s (paused in hidden tabs)
```

The site (`bangkok-transit.com`) is a static Next.js export served as Workers static assets: no server code runs for page views. The one exception is the paid agent API under `/api/*` (see *Paid API (x402)*), the only path routed to a Worker.

### Why a Durable Object

- **Exactly one poller worldwide, by construction.** `idFromName("bts")` always addresses the same object, so there's no lock or leader election to get wrong.
- **A cadence set by the cyclists, not the feed.** Cron triggers bottom out at once a minute; a Durable Object alarm can re-arm itself. Since the upstream moved behind the relay the poller takes a quarter of the network every 90 s, so each station refreshes about every 6 minutes and the countdowns run on in between. To call the upstream less, shrink `BATCH`, not the frequency: the live train markers only use readings under 90 s old, so a longer gap between alarms would make them blink. Between 01:15 and 04:45 it calls nothing at all: the trains are parked, the only possible answer is "not running", and the timetable already says that.
- **State without a database.** Readings live in memory and in the published R2 file (reloaded after an eviction); upstream health lives in the object's own storage, so an eviction doesn't reset the backoff or lose the outage history.
- **Free-plan fit.** An invocation may make at most 50 outbound fetches, so each alarm polls the 15 stalest stations — normally the next quarter of the network, so every station refreshes about every 6 minutes. A station that failed is stalest next time and retried first.

### Why one file on a CDN, not an API

Every user wants the same data. Publishing it once and letting the CDN serve it means the backend does the same work for one visitor or a million. `max-age=0` makes browsers come back to the edge each poll; `s-maxage` lets the edge hold one copy for everyone. `fetch(..., { cache: "no-store" })` only bypasses the browser's own cache — the edge still answers.

Polling a cached file beats WebSockets/SSE here: the data changes every few minutes, the client counts down between updates anyway, and a cached GET costs nothing while a held connection would.

### CORS and the server clock

`live.` gets `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: Date, Age` from a **zone Transform Rule**. The R2 bucket must have **no** CORS policy of its own: R2 adds its header only when a request carries an `Origin`, the edge caches one copy for everyone, and with both sources a response can carry two `Access-Control-Allow-Origin` headers — which browsers reject outright.

`Date` and `Age` are exposed because the client measures the server's clock from them (`Date + Age` for an edge copy) and counts every ETA down on that clock. `serverNow()` takes the later of two estimates — wall clock plus measured offset, and a `performance.now()` anchor from the last response — so a device clock jump or a monotonic clock that paused during sleep can only make data look *older*, never newer.

## Load order: the map first (`lib/map-ready.ts`, `lib/line-geometry.ts`)

On a slow connection the lines and the basemap get the bandwidth first and everything else follows:

1. **The network is drawn from the first frame.** `TransitMap` adds the lines at `style.load` from `loadedLineGeometry()` if the curved track (`public/line-geometry.json`, requested while the map's own chunks download) has already arrived. If not, it draws `stationLineSegments()` instead: straight station-to-station track built from `line-sequences.json` and the stations, which are already in the bundle, so every line is connected through every station before the second download finishes. The curves swap in with `setData` when they land. Before this, a failed or late geometry request left stations on the map and no lines at all.
2. **A failed geometry request retries in the background** (`loadLineGeometryInBackground`: 1 s, 3 s, 8 s, 20 s, then it stays on the straight stand-in). It never blocks the route highlight, which still falls back to straight hops straight away.
3. **Nothing else starts until the map has painted.** `TransitMap` calls `markMapPainted()` on the map's first `idle` (lines, stations and the first view's basemap tiles are on screen); `HomeClient` waits on `whenMapPainted()` before starting the live-times poll (`startArrivalsPolling`) and the offline-map download (`scheduleOfflineWarm`, which then still waits ~8 s and an idle callback, and fetches at `priority: "low"`). `whenMapPainted` gives up after 8 s, so a hung basemap host cannot hold live times back for good. The trains layer already waited for `idle` the same way, and the basemap sprite waits for the stations.
4. Everything below the fold is lazy already: the settings panel, fares, the route sheet's data, place search (only on typing).

Measured on emulated slow 4G (gzip, local server): the first live-times request moved from ~2 s, in the middle of the map's own download, to just after the map's first `idle`; with the geometry file unreachable the old build never drew a line and the new one draws them at the same time as normal. Preloading the MapLibre worker and its 500 KB shared module from `<head>` was tried and **rejected**: the worker's own request does not reuse the preloaded copy, so the file downloaded three times and the lines appeared later. `e2e/offline-first.spec.ts` ("the map comes first") pins the first two points; `tests/line-geometry.test.ts` pins that the committed track is connected through every station and that the stand-in is.

## Preview UI: `/v2` (`app/v2/`, `components/v2/`)

`/v2` is a static preview route in the same export, reachable by URL only (the classic `/` never links to it). It runs the same map, routing, search and live data as `/` through `HomeClient variant="v2"`, with one difference: tapping a station opens a **bottom sheet** (`components/v2/StationSheet.tsx`) instead of the MapLibre popup. The sheet is a React component outside the canvas, so it can use normal document flow, safe-area insets and keyboard focus without the popup's positioning constraints; the data and the actions (Start, Destination, live times) are the same. The only other addition is a small preview badge (`components/v2/PreviewBadge.tsx`) that says it is not the public app.

- **The classic UI is untouched.** `/` still uses the MapLibre popup card, and nothing in the default path renders the preview's components. Both routes are prerendered HTML with no server work, so the preview adds no per-user cost and no new origin.
- **Not indexed.** The preview's layout sets `robots: { index: false, follow: false }` and `/v2` is absent from the sitemap; it is a design preview, not a page for riders or crawlers.
- **Temporary by design.** To remove it once the decision is made: delete `app/v2/` and `components/v2/`, remove the `variant` branch in `components/HomeClient.tsx`, and the preview-only strings from `lib/i18n.ts`. Shared helpers (for example `lib/use-back-layer.ts`, also used by the classic sheets) stay if `/` still uses them. There is no flag to unwind and no data migration.

## History and the back gesture (`lib/use-back-layer.ts`)

Android's back button and the iOS edge swipe fire `popstate`; a static export has no router to intercept them, so the app pushes its own history entries while a layer is open:

- **One tagged entry per open layer.** Opening the search panel, the route sheet or the station sheet pushes an entry whose state carries `__btsLayer: <id>`. Layers nest (search over the route sheet), so entries form a stack; a pop closes the layers above the entry the browser landed on, which keeps a programmatic close from also closing the layer underneath.
- **Closing through the UI goes back too.** It steps over its own entry (`history.back()`) instead of leaving a dead entry behind, and a layer unmounted while still open does the same, so a later back press can never do nothing. The app's own state (the `?from=`/`?to=` route, written with `replaceState`) is merged into the entry, so going back never loses the route.

## Client behaviour (`lib/arrivals-store.ts`)

- One store and one polling loop for the whole app; opening a station never makes a request. The loop starts once the map has painted (see *Load order*), so the first poll no longer competes with the map's own download.
- Seeded from `localStorage` (validated — a stored entry may predate a schema change) so times show before the first response.
- Polling is adaptive to the link and the data: every 15 s normally, 30 s on 3G, 60 s on 2G/slow-2G or with Data Saver on (the Network Information API, where the browser has it), and 2 s while the shared document is still filling after a cold start (bounded, never reset, so one silent station can't keep every tab fast-polling). It re-arms at the new cadence when the connection changes, without sending an extra request. Five quick retries follow the rider returning to the tab or reconnecting. It stops in hidden tabs and with *Pause live updates*; polls immediately on return, on `online`, and on back/forward-cache restore; a watchdog restarts a dead chain. A failure never speeds it up.
- Merges by newest reading per station, so a partial or empty response never wipes what's on screen. When a newer reading stops listing a direction, its older trains are kept, re-timed, and stamped `carried_from` so the card can say how old they really are.
- What the live-times block says is decided once, in `lib/arrivals-view.ts`, and drawn twice: `components/StationEta.tsx` (map card, v2 sheet) and `components/StationArrivals.tsx` (station page). Outside the timetable — or when the next live train is more than 20 minutes out — it returns *service has not started / has ended* with the first train per direction, instead of counting down tomorrow's first trains at 3am.
- Station facts are one component too: `components/StationFacts.tsx` draws the landmark and exits for the map card, the v2 sheet and the station page, so the same station reads the same everywhere. Runs of bare exits collapse to `1–4`.
- Readings older than the freshness window are shown as *last known* (amber, with their age) and keep counting down; past an hour (`PAUSED_AFTER_MS`) the countdowns are spent, so the card says *live times paused since HH:MM* and lets the published timetable answer, and past six hours the reading is dropped everywhere — server, store and render. The app must never say "unavailable" while it still holds a real reading, so a feed that stops for a morning shows a paused card, not a blank one. If the poller reports the upstream down, the card says so.
- The window follows the poller's own cadence rather than a fixed 90 s. The published document carries `poll.everyMs`: the poller deliberately refreshes each station every few minutes, so the window is `everyMs + 60 s`, never past the one-hour pause point. Without that, every card and every station page claimed *last known* between polls while nothing was wrong. Overnight there is no poll at all and therefore no reading younger than the last one before 01:15 — that is why the timetable answers first between the last train and the first, and why the "no data" card says *service has ended*, not *unavailable*.
- The service worker never caches `arrivals.json` (`NetworkOnly`): a cached copy's old `Date` header would wind the client's clock back and make stale times look live.

## Offline (`app/sw.ts`, `lib/offline-warm.ts`)

Everything except live times is local data, so the app is offline-first:

- The shell (`/`) is added to the Serwist precache in `next.config.ts` (a static export's `index.html` isn't in the glob manifest), next to the hashed chunks, `line-geometry.json`, icons and the MapLibre worker. Navigations are answered from the precache, with query strings ignored, so even a never-opened `/?from=…&to=…` link loads offline. Precache entries carry a per-build revision and outdated caches are cleaned up.
- **The content indexes are precached too.** `next.config.ts` lists `/`, `/offline`, `/lines`, `/stations`, `/routes` and `/info`, so browsing the lines and route index offline works without having opened them first. Per-station and per-route pages are not in the precache (there are hundreds); a visited one arrives through the runtime page cache.
- **Offline navigation fallback.** A navigation that neither the network nor the page cache can answer (a link to a page this device never opened, tapped in a tunnel) is answered by the service worker's catch handler (`app/sw.ts`) with the precached `/offline` page (`app/offline/page.tsx`), or a self-contained inline HTML string if even that is missing. Only navigations get a page back; a failed tile or chunk is left to fail so the map's own fallbacks (straight track, last-known times) run. The offline page has no map, data or inline script, and links only to precached pages.
- **Updates are offered, not forced.** A newly deployed worker waits instead of taking over (`skipWaiting`/`clientsClaim` stay off). `components/ServiceWorkerUpdate.tsx` notices the waiting worker and shows "A new version is available" with a *Reload* action (and a dismiss button); only when the rider accepts does it ask the worker to activate (`SKIP_WAITING`) and reload on `controllerchange` (with a 5 s fallback reload). It checks for a new worker at most hourly, starting after the map has painted, and never on an uncontrolled first visit - that waiting worker is the install the page doesn't need to know about. The old build keeps serving the open page until the rider accepts, so a deploy cannot swap chunks under a page that is still using them; closing every tab picks the new build up on the next cold start.
- The files the map cannot start without (`line-geometry.json`, the MapLibre worker, manifest, icon) are listed explicitly in `next.config.ts` with content-hash revisions. Left to the runtime cache they were stored only after a page the worker already controlled had fetched them, i.e. from a visitor's *second* load, so going offline after one visit found no map. `e2e/offline-first.spec.ts` covers offline straight after a first visit.
- The transit network does not depend on the basemap. Our layers are added at MapLibre's `style.load`, not `load` (which waits for the basemap's tiles and fonts), so on a slow connection the lines and stations draw as soon as the map code and style are in; if the basemap style cannot be fetched at all, the map falls back to a plain background (`FALLBACK_STYLE` in `components/TransitMap.tsx`) instead of showing nothing.
- The basemap is cached by a `CacheFirst` rule on `tiles.openfreemap.org` (3000 entries, 90 days). Once the map has painted and the page is idle (see *Load order*), `lib/offline-warm.ts` fetches the style, sprite, Latin/Thai glyph ranges and the vector tiles covering the network (z9–13; 9 is where the map opens) and every station's surroundings (z14) — a few hundred small tiles, once. It is sized to the connection (`warmMode`): the whole set on Wi-Fi, only the overview zooms (~150 tiles, a few MB) on mobile data, nothing on Data Saver or a slow link; "Download the map for offline use now" in Settings always does the whole set. That manual download reports real progress in Settings - one step per finished request, overview zooms first, then street level (`warmMapNow({ onProgress })`), ending with how much is saved and whether the browser granted persistent storage - and explains a failure instead of pretending it finished. The automatic background warm-up stays silent. It asks for persistent storage so the browser doesn't evict the tiles. (The sprite is also held out of the style on a normal load and attached with `setSprite` once the stations are drawn: fetched alongside the files the first draw needs, it costs the network ~0.6 s on slow 4G and ~2.5 s on 3G of bandwidth; see `components/TransitMap.tsx`.)
- **Rider reports survive a tunnel.** A report the browser cannot send (offline, or the report endpoint refuses) is queued in IndexedDB (`lib/report-queue.ts`): newest 50 kept, anything older than 7 days dropped, sent oldest-first on `online` or the next page load, and removed only after the endpoint accepts it. The sheet says "saved" instead of showing a failure. Without IndexedDB it falls back to the honest error.
- `lib/arrivals-store.ts` tracks `offline` (from `navigator.onLine` and the `online`/`offline` events). While offline it makes no requests, keeps counting down last-known times, and resumes at once on `online`. The UI says "Offline" rather than blaming the source.
- `arrivals.json` is polled with `cache: "no-cache"`, so an unchanged document is a 304 revalidated against the edge ETag instead of a full download.

## Map providers (`components/TransitMap.tsx`, `components/GoogleTransitMap.tsx`, `lib/map-provider.ts`)

The default map is MapLibre with OpenFreeMap tiles, cached on the device (see *Offline*): it is the app's promise that it works with no internet, and it makes zero Google requests on its own. The one exception is a place as the destination: the first time, the walk from the station to that place asks Google for road-following geometry (see *Walking geometry*); with no key, offline, or any failure, the walk is drawn as the honest straight line. Settings → Map offers Google Maps as an opt-in extra, only in builds that have a Google key. It is a *twin*, not a rewrite: everything that decides what is drawn (station dots and which dim, line and route geometry, label text and zoom thresholds, camera padding for the route sheet, train placement and text, the station/place/train cards) lives in provider-neutral modules (`lib/map-data.ts`, `lib/train-model.ts`, `lib/label-layout.ts`, `components/map-cards.tsx`), and the two maps differ only in how they draw it. MapLibre uses GeoJSON layers; Google uses native polylines for the track and one DOM overlay (`components/google-layer.ts`) for everything that marks a point (dots with 44 px tap targets, collision-managed names, trains, the GPS dot, cards). Every marker there is a zero-size box at its coordinate, which is what keeps dots exactly on the line (station coordinates are the reference, within ~5 m of the track for 90% of stations, 37 m at worst; `tests/line-geometry.test.ts` pins it). Google zoom numbers run one ahead of MapLibre's; every zoom setting is on MapLibre's scale and converted.

`chooseMap` decides which one mounts: Google only when chosen, keyed, online at load and not already failed; otherwise MapLibre, with a notice if the rider had asked for Google. A bad or blocked key (`gm_authFailure`) or a 15 s load timeout falls back too. Settings rows that only make sense on one map (`provider` in the catalog) are hidden on the other.

## Motion and interaction (`lib/motion.ts`, `lib/route-reveal.ts`, `app/globals.css`)

Everything that moves is one small system, so the app feels like one thing rather than a set of independent effects.

- **One vocabulary.** CSS uses the `--ease-out` token; JS-driven animation uses `easeOut` and the durations in `lib/motion.ts`. Add a new animation by reusing these, not by writing a new curve.
- **Reduced motion is a rule, not a per-feature check.** The OS setting and the in-app *Reduce motion* both zero every CSS animation, transition and delay (`app/globals.css`); JS animation reads `motionDuration()` (`lib/settings-store.ts`), which returns 0. A new animation must go through one of the two.
- **Route draw-in.** `revealParts` (pure, tested) returns the route as drawn at a fraction of its length, origin first; MapLibre feeds it into the GeoJSON source and Google into the polylines' paths, one `requestAnimationFrame` loop each. The geometry is computed once per animation, not per frame.
- **Route sheet.** Opens with an eased slide; its grabber and header drag it between snap heights (or tap the grabber); rows ease in one after another (`.bt-rise`). Tapping a stop shows that station on the map and leaves the sheet open.
- **Station tap.** The tapped station gets a ring that grows out of its dot and lasts as long as its card. The card lists every line there. Tap targets are 44 px or more (`STATION_HIT_PAD` on MapLibre, the 44 px buttons on Google) and where two overlap the nearest dot wins. The camera pans just enough to keep the dot and its card on screen (`panToReveal`, sized from the measured open card via `cardRoom`), and when a station is brought into view with the route sheet open, the part of the map the sheet covers counts as hidden (`focusPadding`, `focusShiftPx`). Choosing Start or Destination ticks the button and the card closes a moment later (`CARD_LINGER_MS`), only if it is still the same card.
- **Both maps, one decision.** Padding, reveal distance, hit size, timings and the route draw-in fraction are in shared modules; each map only applies them (MapLibre `easeTo` offset and GeoJSON, Google `panBy`/polylines and a DOM ring).

## Station alert (`lib/stop-alert.ts`, `lib/use-stop-alert.ts`, `lib/alert-output.ts`)

Pure target selection (`alertTargets`, `dueTarget`) is separate from the browser outputs. The destination always rings, plus optionally the station 1–3 rode stops before it and line changes; a fix within ~300–500 m (widened to its accuracy, ignored past 1 km) triggers a target once. Outputs are a synthesised Web Audio chime (no asset, no CSP change; unlocked by the tap that enables alerts), `navigator.vibrate`, an assertive on-screen alert, a service-worker notification if permitted, and a screen wake lock while a trip is watched. Nothing leaves the device.

Platform behaviour the audio code deliberately handles (each has a test):

- **iPhone silent switch.** iOS mutes Web Audio on silent unless the page declares a playback session, so `unlockAudio()` sets `navigator.audioSession.type = "playback"` (Safari 16.4+; absent elsewhere, where nothing mutes the chime).
- **Unlock inside a tap.** The `AudioContext` is created and resumed in the tap that turns alerts on (plus a one-sample silent buffer, which older iOS needs), because the chime later fires from a GPS update, not a tap. "Test sound" re-runs the unlock in its own tap.
- **Suspended or closed context.** iOS suspends the context on lock/call/Siri and can close it. A closed one is replaced on the next tap; a suspended one is resumed and the notes are scheduled only once it is `running` (a suspended clock is frozen).
- **No vibration on iPhone.** No iPhone browser (Safari, Chrome, Firefox - all WebKit) has the Vibration API; `vibrate()` is a silent no-op there. Android Chrome and Samsung Internet vibrate, but Chrome ignores it until the page has been tapped once.
- **Notifications and Wake Lock** are absent in an iPhone Safari tab (notifications need the installed app) and Wake Lock before iOS 16.4; both degrade to no-ops.

## Live train positions (`lib/live-trains.ts`, `components/live-trains-layer.ts`)

The map draws BTS Sukhumvit and Silom trains moving along the track. The feed has no positions, only "train 087 is due at Siam in 5.9 min", but the same `train_no` is listed at every station ahead of it. Each sighting is a (station, arrival time = reading timestamp + ETA) pair; the train stands at each station for the line's dwell time (`data/hop-times.json`), then eases to the next one by the next sighting's time; a station the feed skips is still stopped at, with the time shared by running times. The hop before its first sighting takes its running time from the same file. `estimateTrains` is pure (no map, no DOM); the layer converts each estimate to a point on the real curved track (`trackBetween`) about four times a second. Trains are drawn as a bold high-contrast arrow (navy, white outline, dark edge; 3:1 on any basemap) rotated to the track's bearing, with a "line · destination" text label from zoom 14 so direction never relies on shape or colour alone, plus a visually hidden list of the same trains (buttons that open the card) for screen readers and keyboard. The layer is added only after the map is idle (`startLiveTrainsWhenIdle`), so it never delays first paint. Tapping one (44 px target, station taps win) opens a card with its number, direction and next stop that follows it.

- **No extra cost.** It reads the arrivals the client already holds, so there is no new request, API route or server work. It is client CPU only (~60 stations, tens of trains).
- **Estimates, not GPS.** Positions are inferred, so they can be off by part of a hop, and a train that no station nearby lists is not drawn.
- **Honest data.** Only readings younger than `FRESH_FOR_MS` are used - extrapolating last-known times would show trains where they no longer are. A train is dropped 45 s after its last sighting, and one whose preceding stations are missing from the feed (a failed poll) is not drawn until it is within a minute of the first station that knows about it.
- **Turnarounds.** A train reaching a terminus is listed as arriving on one platform and leaving on the other; it is drawn once, as the arriving train until that has played out.
- **BTS only.** No other line has a live feed. Nothing is drawn for them rather than faking it from the timetable.

## Routing (`lib/transit-graph.ts`)

- Nodes are station codes. Ride edges come from `data/line-sequences.json`, where each line is one or more **segments** — branches share a station (SRT Light/Dark Red at Krung Thep Aphiwat, Pink's Muang Thong Thani spur at PK10), and MRT Blue is one segment that visits Tha Phra twice (trains run Lak Song → Tha Phra → round the loop → Tha Phra → Lak Song). A line's termini are its segments' ends, which is also what the boarding direction and the live-arrivals platform matching use; a loop-closing end hands over to the other end, so every Blue train ends at Lak Song and the route sheet adds the first stop ("Board toward Lak Song (first stop Charan Sanitwong 13)") to tell the two Tha Phra platforms apart. Each segment is its own train service, so moving between the Pink trunk and the Muang Thong Thani spur counts as a change.
- Walk edges come from `data/interchanges.json` (16 curated pairs). Same-building interchanges (Siam, Tao Poon) are a single node carrying several lines.
- Dijkstra over *(station, how you arrived, service)* states, so a change of line can be charged properly. Cost is estimated minutes: per hop the scheduled running time + stop time from `data/hop-times.json` (OTP's GTFS feed, built by `scripts/build-hop-times.ts`; BTS, Gold, MRT Blue/Purple, ARL, SRT Dark Red and Light Red), or for lines without usable feed times (Yellow, Pink) 0.5 min dwell + distance at 40 km/h with a 1.15 track-detour factor; 5 min per change; 3 min + 75 m/min per walk.

## Trip time and service hours (`lib/trip-time.ts`, `lib/service-hours.ts`, `data/service-hours.json`)

`findPath` returns in-system minutes only; its total deliberately excludes the wait for the first train. `tripTiming(path, arrivals, now)` adds that wait once, from the live next arrival in the boarding direction when the station has fresh BTS data, otherwise half the line's headway at this hour. Both the header and the route sheet use this one helper, so the two numbers cannot disagree.

`tripTiming` also answers "will I make the last train?": `minutesUntilLast(line, now)` counts to that line's last departure across midnight, and when the wait is longer than the time left `lastTrainRisk` is set. The route sheet then says the last train leaves around HH:MM instead of implying the trip is fine - a 23:58 route that boards after the 00:05 departure is a lie the minutes alone cannot catch. While service is running the upstream `near_end_of_service` flag adds "Last trains soon - around HH:MM" to the station card, v2 sheet and station page, using the earliest last train of the station's lines.

`data/service-hours.json` holds each line's first/last departure and typical peak/off-peak/late headways in Bangkok wall-clock time. `serviceStatus` treats a window that crosses midnight (05:15–00:05) as two intervals: running from 05:15 to 00:05, and *not started* for the 00:05–05:15 gap, which is before today's first train. Outside the timetable the route sheet says so and names the first train, and the station card, the v2 sheet and the station page use the same phase. The file is a curated fallback until `scripts/build-service-hours.ts` measures the same numbers from the Namtang GTFS feed.

## Station details and local search (`data/stations.json`, `data/places.json`, `lib/places-index.ts`)

Stations carry optional `exits` and `landmark`; `components/StationFacts.tsx` renders them when present on the map card, the v2 sheet and the station page. Both fields come from one cached Overpass query in `scripts/fetch-station-details.ts` (entrances within 300 m of the station, ODbL), so a station whose entrances OpenStreetMap has not mapped shows no exits row at all — roughly half the network today. That gap is a missing source, not a missing feature: exit numbers are never invented. Re-running the script fills in what OSM has added; anything a person checks on the operator's own page goes in `data/station-exits.json`, an overlay keyed by station code that wins field by field, and `npm run report:gaps` prints what is still missing per line. `data/places.json` is a bundled index of well-known places mapped to their nearest station; it is loaded as its own chunk on the first non-empty search query (so its ~100 KB never reaches the initial bundle) and filters locally, so offline and default users can search "Siam Paragon" or "BKK airport" without a Google request. Google Places remains the opt-in fallback for queries the index does not cover, shown as a separate "More places from Google" group. Both datasets are generated by scripts from OpenStreetMap (ODbL) and committed, so lookups cost nothing at runtime.

Live arrivals exist for the BTS lines only (Sukhumvit and Silom, 61 of 192 stations): that is the one operator whose site serves arrivals in a form a Worker can read. MRT Blue/Purple/Yellow/Pink, the Airport Rail Link and both SRT Red lines publish no public realtime endpoint (checked December 2026; Namtang offers static GTFS only), so those stations show the published timetable instead of a countdown. Adding an operator means one adapter in the poller and one entry in `lib/bts.ts`, not a second poller.

## Fares (`lib/fares.ts`, `lib/use-fares.ts`, `data/fares.json`)

Shown in the header and route sheet once a start and destination give a route. Computed in the browser from the route's legs and a bundled JSON file, so they cost nothing per user; the file (~65 KB) is a separate chunk, loaded the first time a route exists (`useFares`). Each fare system is charged separately: BTS (Sukhumvit, Silom and Gold share one table), MRT Blue, Purple, Yellow, Pink, the Airport Rail Link and the SRT Red Line. A walk or a change of system starts a new fare and the per-system fares are summed (no through-ticket is assumed), except where an operator publishes a rule. Those live in `data/fare-rules.json`, one record each with its source, a confidence tag and an effective date range (checked in Bangkok time; `enabled: false` records are kept but never applied): MRT Blue ↔ Purple at Tao Poon (entry fee charged once, 14 baht), Blue → Yellow at Lat Phrao and Purple → Pink at Nonthaburi Civic Center (15 baht off the second entry fee, refunded to the same EMV card within 30 minutes), and the 40-baht day cap for Purple plus Red (EMV, to 30 Nov 2026). The route sheet states each applied rule with its condition. The 2027 joint ticket is recorded but off until the regulation exists. A pair the data lacks shows "fare unavailable" and marks the total partial, never a guess.

Data: `scripts/scrape-fares.ts` rebuilds `data/fares.json` from public sources (see `scripts/README.md`): OTP's Namtang GTFS for BTS, Purple, Yellow, Pink and ARL (station-pair matrices, spot-checked against the operators' Royal Gazette tables), srtet.co.th for Red, and the Gazette table for Blue (the feed lags it). `.github/workflows/update-fares.yml` runs it monthly and commits to `main` only if its guards and `npm test` pass; a failure leaves the data untouched and emails the owner.

## Search and settings (`components/StationSearch.tsx`, `components/settings/`, `lib/settings-store.ts`)

- The search input is 16px (`text-base`): iOS Safari zooms the whole page when a focused input is smaller, and page zoom must stay enabled (WCAG 1.4.4), so the font size is the fix, not `maximum-scale`. `e2e/navigation.spec.ts` guards it.
- While the box is empty the panel lists every station by line (`lib/station-groups.ts`); typing switches to ranked matches.
- Station matching is typo-tolerant (`lib/fuzzy.ts`, ~1 KB, no dependency): exact > starts-with > contains > letters-in-order > a few typos away (none allowed for queries under 4 characters, one for 4-5, two for longer). It is a separate chunk fetched the first time the panel opens, with plain substring matching as the fallback until it arrives, so the first page load is unchanged.
- **Settings are lazy.** `lib/settings-store.ts` (typed defaults, allowed values/ranges, parse) is the only settings code the main bundle needs, because the map, search and arrivals code read it. The menu itself - `components/SettingsMenu.tsx` is just a button and a dialog frame - downloads `components/settings/SettingsPanel.tsx` when first opened (or on hover), and each section's rows (`components/settings/catalog/*.ts`, plain data with EN/TH text) load only when that section is expanded or searched. To add an option: add the field to `Settings`/`DEFAULT_SETTINGS` (and `CHOICES`/`RANGES` if bounded), a row in a catalog file, and wire it where it takes effect; `tests/settings-store.test.ts` checks defaults against their allowed values.
- Settings persist in `localStorage` (`bts:settings:v1`), restored in an effect after hydration (theme and text size are also applied by a tiny inline script in `app/layout.tsx` before first paint, so a saved dark theme doesn't flash light). Nothing is sent anywhere, so there is no cost. Defaults equal the pre-settings behaviour, except that while a route is shown, trains that are not on it are hidden (`otherTrains`; "grey out" and "show" are options).
- Route preferences are `findPath` options (`fewerChanges`, `avoidWalking`, `walkSpeed`, `changeMinutes`); the minutes shown never include the preference penalty. `unusedLines` is different: a hard rule, not a preference. Settings -> Lines has two independent switches per line, "On map" (`hiddenLines`) and "Routes" (`unusedLines`); a line turned off for routes is never ridden, even if that leaves no route. When that is the only reason there is none, `linesInTheWay` names the lines and the route sheet offers to turn them back on in one tap. (There used to be a soft "lines to avoid" penalty; it was dropped because "avoid, but still used when it is much faster" was impossible to predict.)
- Route-only trains: `routeHops` / `trainOnRoute` (`lib/live-trains.ts`) match each train's heading to the route's directed hops; the layer filters or fades by the `onRoute` feature property (`components/live-trains-layer.ts`).
- **Station alert sound** (`lib/alert-output.ts`) plays the chime twice over: Web Audio, and a generated WAV through an `<audio>` element (`media-src blob:` in the CSP). On an iPhone, Web Audio can be muted by the ringer switch while media playback is not. "Test sound" reports what actually happened instead of staying silent.

### Online place search (`lib/google-places.ts`)

Below the station matches, the search box lists places (malls, hospitals, hotels, restaurants, streets, addresses) from Google Places API (New) Text Search (`places.googleapis.com`), limited to greater Bangkok with a 50 km location bias. Picking one drops a pin and a card with a Static Maps image, the nearest station and Start / Destination buttons for it. This is one of two deliberate browser-to-third-party calls (the other is walking geometry, below): it needs the network (offline it says so and stations still work), it is debounced (350 ms, min 2 characters), cancelled when stale, and cached in memory only, because Google's terms forbid keeping place names, addresses or coordinates; the service worker never stores it (`app/sw.ts`, `NetworkOnly`), and it can be switched off in Settings ("Search places online"). It uses `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, a browser key restricted by HTTP referrer and to the Places/Maps APIs, and is billed per Text Search request (5,000 free Pro calls a month, then $32/1k), so the key restrictions and quota are the cost control; it adds no cost to our own infrastructure. Its origins are in the CSP `script-src`/`connect-src`/`img-src` (`public/_headers`; `e2e/platform.spec.ts` pins the list). E2E tests mock it (`servePlaces`) and block the service worker for those specs, since the worker answers cross-origin fetches where Playwright's mocking cannot reach.

### Walking geometry (`lib/walking-route.ts`)

When a place is the destination, the dotted walk is road-following geometry from the Google Routes API (`routes.googleapis.com/directions/v2:computeRoutes`, `travelMode: "WALK"`). The straight estimate paints first and is replaced when the answer arrives, so the map never waits. One request per station→place pair, deduped while in flight and cached in `localStorage` for 7 days (rounded coordinates are the key), which is what keeps it to roughly one call per destination a rider actually chooses, not one per view or per poll. No key, offline, or any error (quota, network, bad response) leaves the honest straight line, and the route sheet always offers a Google Maps walking-directions link. It uses the same `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`; enable the Routes API on that key, and the same referrer restriction, daily quota and budget alert cover it. `connect-src` already allows `https://*.googleapis.com`, so the CSP needs no extra origin, and nothing is added to our own infrastructure.

`lib/use-walking-route.ts` keys its result by the four coordinates, so a new destination reads as "no road route yet" without clearing state in an effect; the request is aborted on unmount or change.

## Cost model

All numbers per day unless stated; limits are Cloudflare's free plan (checked against Cloudflare's pricing docs, October 2026). None of them depends on the number of users.

| Resource | Usage | Free limit | Share |
| --- | --- | --- | --- |
| Durable Object requests (alarms + watchdog RPC) | ≈ 860 alarms + 1,440 cron calls ≈ 2,300 | 100,000 | ~2% |
| Durable Object duration (128 MB) | ≈ 1,000 GB-s (≈820 alarms while trains run, ~1.2 s awake each; none between 01:15 and 04:45) | 13,000 GB-s | ~8% |
| Worker requests (cron) | 1,440 | 100,000 | ~1.5% |
| R2 Class A (writes) | ≤ 860/day ≈ 26k/month; identical documents are skipped | 1M / month | ≤ 3% |
| R2 Class B (reads) | edge revalidations go through one upper tier (Smart Tiered Cache, enabled): ≤ 8,640/day ≈ 260k/month | 10M / month | ~3% |
| Static assets | every page view | unlimited, free | — |
| Paid API Worker (`/api/*` only) | one invocation per API call, paid or 402 | 100,000 / day | scales with agent traffic, not riders; see *Paid API (x402)* |
| CDN bandwidth / R2 egress | every client poll | free | — |
| Upstream API (via the relay) | ≈ 10 calls/min while active (≈ 820 alarms × 15 stations ≈ 12,300), ~6 min per station | (their rate limit ≈ 180/min) | — |

The relay moves the egress, not the load, and it is one constant-cost box: the same ~10 calls/min whether one rider or a million.

Nothing here is tight any more. The 90-second cadence cut Durable Object time by roughly an order of magnitude, and the two details that used to matter still do: timeouts are cancelled as soon as a poll finishes (an `AbortSignal.timeout()` left a 9.5 s timer pending after every poll, keeping the object busy), and the poller backs off to a 3-station probe every few minutes when the upstream is down rather than staying awake for 31 failing calls on the normal cadence.

## Paid API (x402)

`/api/v1` is a pay-per-call API for AI agents, the owner's one deliberate exception to "no server code". Agents pay with [x402](https://x402.org) (HTTP 402, USDC). Everything riders and crawlers use stays free and static.

- **Routing.** `wrangler.jsonc` has `main: worker/index.ts` and `assets.run_worker_first: ["/api/*"]`. Only `/api/*` runs the Worker; every other request is a static asset served without running code, so page views are still free and unlimited. Never widen that list.
- **Code.** `lib/paid-api.ts` (pure): `PAID_ENDPOINTS` is the only place prices live, plus the JSON each endpoint returns. `worker/app.ts`: a Hono app with `@x402/hono`'s `paymentMiddleware` (x402 v2, scheme `exact`, `ExactEvmScheme`); `worker/index.ts`: the entry, default export only (workerd rejects other named exports).
- **Endpoints.** Free: `GET /api/v1` (price list, network, pay-to address, test-mode flag). Paid: `/api/v1/arrivals?station=` $0.002, `/route?from=&to=` $0.005, `/stations/:slug` $0.001, `/lines/:slug` $0.001. Live arrivals are read from the same CDN-cached `live.` document the site uses (never from the upstream), so they add no upstream calls.
- **Money flow.** Unpaid call -> 402 with a `PAYMENT-REQUIRED` header (price, USDC address, our address). The agent signs and retries with `PAYMENT-SIGNATURE`; the facilitator verifies it; the handler runs; settlement happens only if the handler succeeded (status < 400). So an unknown station or a missing reading is never charged. The Worker holds no private key and no secret: it only names the address to pay.
- **Config** (public `vars` in `wrangler.jsonc`): `X402_PAY_TO` (an EVM address), `X402_NETWORK` (`eip155:84532` Base Sepolia **test** network, or `eip155:8453` Base mainnet), `X402_FACILITATOR_URL`. Invalid config makes every `/api/*` route answer 503: data is never served free by accident.
- **Facilitator sync (a bug we hit).** `@x402/hono` must sync once with the facilitator before it can build a 402, and by default starts that sync inside whichever request is first. On Workers a request's in-flight work is cancelled when it ends, so a free `GET /api/v1` arriving first killed the sync and every later paid request hung forever (reproduced under `wrangler dev`; plain Node and unit tests cannot show it). `worker/app.ts` therefore owns the sync: it starts from the first *paid* request, is kept alive with `ctx.waitUntil`, is shared by concurrent requests, is bounded (12 s), and a failed or stuck attempt is dropped so the next request retries. Do not switch back to the library's start-on-create behaviour. `e2e/paid-api.spec.ts` (burst after the free index) and `tests/x402-worker.test.ts` guard it.
- **Failure modes.** Facilitator down or slow (10 s per call, 12 s for the first sync): 503, nothing served, nothing charged. Live feed down: arrivals 503/404, not charged. Settlement is the facilitator's job: a timeout there is indeterminate (the facilitator may still have settled), which is inherent to x402.
- **Safety nets.** `app/sw.ts` never caches `/api/` (a cached paid response would reach someone who didn't pay); responses are `Cache-Control: private, no-store`. `tests/x402-worker.test.ts` runs the app against a fake facilitator and checks: every paid route is 402 unpaid, a paid call settles exactly once, failed calls are not settled, a rejected or unreachable facilitator leaks no data, bad config serves nothing. `e2e/paid-api.spec.ts` boots the real Worker under `wrangler dev`.
- **Cost.** An invocation happens for every call, including unpaid 402s. Cloudflare's free plan allows 100,000 Worker requests/day and ~10 ms CPU per request (a route search measured ~2 ms); beyond that a paid Workers plan ($5/month) is needed, which paid calls should cover. A flood of unpaid requests costs us but not the owner's income; add a Cloudflare rate-limiting rule on `/api/*` (docs/operations.md) to cap it.
- **Terms.** The live arrivals come from the API behind www.bts.co.th (`www.ebm.co.th/mobapi-routemap`, read only by the poller via the Thai relay, which reproduces the website's own client-side request encryption - see `lib/bts-tta.ts`). It is the operator's website feed, not a published, licensed API, and its terms are not known to this repo. Selling access to data derived from it may be restricted or objected to. Check before taking real money for `/api/v1/arrivals`; removing its entry from `PAID_ENDPOINTS` (and the Worker route) drops it.
- **Going live (real money).** See docs/operations.md.

## Failure modes

| What breaks | What users see | What happens |
| --- | --- | --- |
| Upstream 5xx / timeouts / 403 | Last-known times in amber, then "BTS live times are unavailable" | After two failed cycles: state `down`, incident opened, probe 3 stations with backoff (20 s → 15 min). First answer closes the incident. |
| Relay or tunnel unreachable (home line offline, DNS) | Same as an outage: last-known, then unavailable | Recorded like any upstream failure (`upstream 502` / connection error), same backoff. Recovery steps are in `server/relay/README.md`; a `401` there means the Worker's `RELAY_KEY` and the relay's key disagree. |
| Upstream 429 | Some stations a few seconds older | The cycle stops sending at the first 429; the rest are stalest next time. |
| Poller alarm chain stops | Times age into "last known" | The cron watchdog re-arms it within a minute. |
| `poll.at` hours old overnight | Nothing: cards show *service has ended — first train ~05:xx* from the timetable | By design. The poller makes no calls between 01:15 and 04:45, so the last write of the night is the one before the window. |
| Durable Object evicted | Nothing | Readings reload from R2, health from storage; a code that already has a reading counts as tried, so the document stays "complete" (no fast-polling burst). |
| Phone offline | "Offline" notice; last-known times keep counting down; everything else works from cache | No requests while offline; immediate poll on `online`. |
| Phone flaky | Last-known times keep counting down | Retries at the normal cadence. |
| R2 origin errors | Nothing | The edge serves its last copy for up to 5 min (`stale-if-error`); clients show each reading's age. |
| Phone clock wrong | Nothing | Countdowns use the server's clock. |
| Payment facilitator down or slow | Agents get 503 on `/api/v1` paid calls; the website is unaffected | Nothing is served or charged; retry later. Check https://x402.org/facilitator/supported. |
| `live.` loses edge caching or gets a second CORS header | Possibly no live times (CORS) or more R2 reads | `check-live` fails within 30 minutes and GitHub emails the owner. |

## Performance budget (`e2e/performance.spec.ts`)

The first visit is measured, not assumed. `e2e/performance.spec.ts` opens `/` in a fresh browser context (empty HTTP cache) through the DevTools protocol with **Slow 4G** (1.6 Mbps down, 750 kbps up, 150 ms latency) and the **CPU slowed 4x** — a mid-range phone on a train, not a laptop on fibre. Measurement runs from navigation until the transit network has drawn (`window.__map` with the stations layer) plus a 1.5 s settle, so work that deliberately starts after first paint (the train layer, the offline warm-up, the next poll) does not count.

| Metric | How it is collected | Budget |
| --- | --- | --- |
| LCP | `PerformanceObserver` (`largest-contentful-paint`, buffered) | ≤ 6000 ms |
| CLS | `layout-shift` entries without recent input | ≤ 0.1 |
| JS transfer | `resource` entries with a `.js` path, `transferSize` (or `encodedBodySize` when a cached/worker copy reports 0) | ≤ 600 KB |

The JS figure is the app's own chunks: MapLibre's tile worker is served as `maplibre-gl-worker.mjs` from `public/maplibre/`, so it is not in this count (it arrives with the map and is precached for offline use). The budget is about what the page's own code adds to a first load.

The measured numbers are printed (`[perf] LCP … · CLS … · JS …`) and attached to the Playwright report, so a failure shows how far off it is. The budgets are regression guards, not targets: there is plenty of room on purpose. The spec retries once and is serial because a shared CI runner occasionally produces a one-off number; a real regression fails both attempts.

It is skipped unless `PERF` is set — `npm run test:perf` — so the normal e2e run stays fast, and it runs only in the Chromium desktop project because the throttle is a CDP feature and one viewport is the measurement. CI has a separate `perf` job (`ci.yml`) that builds and serves the site through `wrangler dev` exactly like the e2e job. Nothing here is Lighthouse and no dependency was added: it is a page in the browser we already ship.

The budget is tied to the cost rule: when a measurement fails, fix it by deferring or splitting the work (lazy chunks, start after `whenMapPainted()`), never by adding an API route or anything that runs per user.

## Testing

- `tests/` (Vitest): routing, data invariants, ETA formatting, payload validation, the arrivals document, track geometry (including that the committed track is connected through every station, the straight stand-in, and the geometry retry), the map-painted gate, and the client store's cadence, clock and merge logic.
- `cloudflare/poller/test/` (Vitest in workerd via `@cloudflare/vitest-plugin`): the real Durable Object with a local R2 bucket and a mocked upstream — batching, 429 handling, outage backoff and recovery, skipped writes, eviction — plus pure tests of the scheduling module.
- `tests/alert-output.test.ts` also runs the alert outputs against fake browsers (iPhone iOS 16.4+ and 15-16.3, Android Chrome/Samsung Internet/vibration refused or throwing, desktop, plus failing audio APIs) - the place for behaviour that differs by iOS version or API failure.
- `e2e/alert-devices.spec.ts` (Playwright, the `alert:*` projects defined in `e2e/alert-devices.ts`; `npm run test:alert`) runs the station alert on more than 25 phone profiles in priority order: iPhone Safari and Chrome, the iPhone range (SE to 17 Pro Max), Android (Pixel, Galaxy, foldables, Samsung Internet), desktop last. iPhones run real WebKit (what Chrome on iPhone is too), Android runs Chromium. It probes Web Audio and vibration: context unlocked inside the tap, running when notes are scheduled, recovery from suspended/closed, the playback session, vibrate only where present, and the button fitting the screen. It cannot hear sound or flip the silent switch; that is the manual checklist in `docs/operations.md`.
- `e2e/` (Playwright, desktop + Pixel 7; includes offline reload after one visit, the station alert, and axe-core WCAG 2.2 AA audits) against the production build served by `wrangler dev` with the real response headers: tap a marker, search, plan a route, walking transfer, URL sync, Thai, outage message, headers/manifest. Any console error or CSP violation fails the test.

## SEO and AI discoverability

The map is a canvas, so crawlers see little on `/` by itself. Search visibility comes from static, build-time pages that cost nothing per request:

- `lib/seo.ts` is the single source: site URL, line names (EN/TH), station slugs (`siam-cen`), the curated route pairs (`HUB_CODES`), `pageMeta()` and the JSON-LD builders. `lib/llms.ts` builds `llms.txt`/`llms-full.txt` from the same data.
- `app/(content)/` holds `/lines`, `/lines/[line]`, `/stations`, `/stations/[slug]`, `/routes`, `/routes/[slug]` - `generateStaticParams` over `data/*.json`, no client JS beyond Next's. Route pages use `findPath`, so times match the app. Add a hub station to `HUB_CODES` to grow the route set (every pair of hubs becomes a page).
- `app/robots.ts`, `app/sitemap.ts` and the `llms*.txt` route handlers are `force-static`. Robots explicitly allows the AI crawlers.
- `/` carries a screen-reader-only text block (`components/SeoContent.tsx`: lines, popular routes, FAQ + `FAQPage` JSON-LD); the root layout adds `WebSite`/`WebApplication` JSON-LD and Open Graph/Twitter tags. `public/og/og-default.png` is generated by `node scripts/build-og.mjs` (set `CHROMIUM_PATH` if needed).
- Tests: `tests/seo.test.ts` (slugs, routes, JSON-LD) and `e2e/seo.spec.ts` (crawl files, sitemap URLs resolve, real 404s).

### Agent discovery (static files; the paid API it points to is a Worker, see below)

Answers an agent-readiness scan (isitagentready.com) with files that cost nothing per request:

- **Content signals** - `app/robots.ts` writes `Content-Signal: search=yes, ai-input=yes, ai-train=no` (`CONTENT_SIGNAL` in `lib/seo.ts`) into every `User-Agent` group, because a crawler that matches a named group ignores the `*` one. It states what content may be used for; access is still the `Allow` lines. Change the policy in that one constant. Leave Cloudflare's *AI Crawl Control* managed robots.txt off, or it will overwrite this file.
- **API catalog** - `public/.well-known/api-catalog` (RFC 9727 linkset) lists the one real public API, the live arrivals document, with `service-desc` -> `public/openapi.json` (OpenAPI 3.1 of `ArrivalsDocument`) and `service-doc` -> `llms.txt`, which has a "Live arrivals data" section. `tests/discovery.test.ts` fails if the schema stops matching `lib/arrivals-document.ts`. The file has no extension, so its `application/linkset+json` type comes from `public/_headers`. This points agents at our CDN-cached file, never at the upstream.
- **Link headers** - `/` in `public/_headers` also names the catalog (`api-catalog`), the OpenAPI file (`service-desc`), `llms.txt` (`service-doc`, `describedby`) and the markdown twin (`alternate`). Only the home page; `e2e/platform.spec.ts` checks the SEO pages have none.
- **Markdown twins** - `lib/markdown.ts` builds a plain-markdown copy of every sitemap page from the same data as the HTML (`/md/index.md`, `/md/lines/<slug>.md`, `/md/stations/<slug>.md`, `/md/routes/<slug>.md`, plus the three index pages), emitted as static files by `app/md/[...path]/route.ts` (about 440 files). `/md/*` gets `text/markdown` from `public/_headers`. Each page's metadata (`pageMeta`) advertises its twin with `<link rel="alternate" type="text/markdown">`, and `llms.txt` mentions them.
- `scripts/check-live.mjs` checks the production effects (Content-Signal, catalog type and anchor, Link rels, a twin's type).

**Deliberately not done** (so a scan will still flag them):

- *Markdown for Agents* - answering `Accept: text/markdown` on the HTML URL. Workers static assets route by path only, so it needs a Worker on every page view (breaks "costs must not scale with users"), or Cloudflare's own Markdown for Agents, which needs a Pro plan or higher (breaks "nothing that needs a paid plan"). The twins above are the free substitute. Revisit if either rule is waived.
- *auth.md, ACP, AP2, MPP, UCP, x402* - agent registration, commerce and payment protocols. The site has no accounts, checkout or paid endpoints, so publishing these documents would advertise endpoints that do not exist. Do not add placeholder files to satisfy a scanner.

Not doable from code: verify the domain in Google Search Console / Bing Webmaster Tools and submit `https://bangkok-transit.com/sitemap.xml`. Only the apex domain should be indexed; add a `www` -> apex redirect rule in Cloudflare if both hostnames are served.

