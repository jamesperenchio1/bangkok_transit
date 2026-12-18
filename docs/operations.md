# Operations

Everything that runs in production, what's configured outside the repo, and how to tell what's wrong.

## What's deployed

| Piece | Where | Deployed by |
| --- | --- | --- |
| Site (static export + paid API) | Worker `bangkok-transit`, static assets plus a small Worker that runs only for `/api/*` (`wrangler.jsonc`, `worker/`), on `bangkok-transit.com` and `www.` | Cloudflare Workers Builds, repo root, on push to `main` |
| Poller | Worker `bangkok-transit-poller` with the `ArrivalsPoller` Durable Object and a `* * * * *` cron (`cloudflare/poller/wrangler.jsonc`) | Cloudflare Workers Builds, root `cloudflare/poller`, on push to `main` |
| Live document | R2 bucket `bts-live`, object `arrivals.json`, custom domain `live.bangkok-transit.com` | Written by the poller |
| Upstream relay | `ubuntu-server.tailbf681c.ts.net` → one `node` service on the home server in Bangkok (`server/relay/`, systemd `bts-relay`) | Hand-installed over SSH — see `server/relay/README.md` |

The relay exists because the arrivals origin started answering `403` to every non-Thai address on 2026-12-12. It is a dumb forwarder: the poller still makes every call and publishes the only document, so nothing per-user runs on the home line. `cloudflare/poller/wrangler.jsonc` sets `UPSTREAM_BASE`; the shared key is the Worker secret `RELAY_KEY`, which must match `BTS_RELAY_KEY` in `/etc/bts-relay.env` on that server.

Every other branch (e.g. a PR) is deployed by Workers Builds as a **Worker Preview** (`npx wrangler preview`), which is why both `wrangler.jsonc` files carry an empty `previews` block — without it those builds fail. A site Preview gets its own URL, posted on the PR. A poller Preview is inert: Previews inherit no bindings (so it can't write the production R2 document), get their own Durable Object namespace, and Cron Triggers only fire production.

Both builds use Node 22 (`.node-version`). The site's `wrangler.jsonc` runs `npm run build` itself, so Workers Builds needs no build command. The poller has `workers_dev` and preview URLs off: its only entry points are the cron and the alarm.

## Configuration that lives in the Cloudflare dashboard

None of this is in code, so `scripts/check-live.mjs` checks the effects of each item.

1. **R2 custom domain** — bucket `bts-live` → Settings → Custom Domains → `live.bangkok-transit.com`.
2. **Edge caching for `live.`** — `cf-cache-status` must be `HIT`/`EXPIRED`/`REVALIDATED`, never `DYNAMIC`. (JSON isn't cached by default; a Cache Rule "eligible for cache" on hostname `live.bangkok-transit.com` that respects origin `Cache-Control` does it.) Without it every client poll becomes an R2 read.
3. **CORS Transform Rule** — Rules → Transform Rules → Modify Response Header, hostname `live.bangkok-transit.com`: set `Access-Control-Allow-Origin: *` and `Access-Control-Expose-Headers: Date, Age`.
4. **No CORS policy on the R2 bucket.** With both, responses can carry two `Access-Control-Allow-Origin` headers and browsers reject them.
5. **Smart Tiered Cache** (on, free) — Caching → Tiered Cache → Smart Tiered Cache. Edge locations then revalidate against one upper tier instead of each hitting R2, so R2 reads stay flat regardless of where users are.
6. **Early Hints** (on, free) — Speed → Settings → Content Optimization → Early Hints. The home page carries `Link` headers in `public/_headers` (preconnect to the tile host, preload of the map style and `line-geometry.json`). With the toggle on, Cloudflare caches those headers and sends them as a `103 Early Hints` response while it is still producing the page, so the browser starts those downloads before the HTML arrives; the headers also work as plain headers with it off, just later. It needs HTTP/2 or HTTP/3 and Chrome 94+ (others ignore the 103). Cloudflare only generates a 103 for pages with no file extension or `.html`, status 200/301/302, with `Link` headers of `preload`/`preconnect` — the home page `/` qualifies. It costs nothing and adds no Worker requests. To confirm it is on, after one warm-up request: `curl -sv --http2 https://bangkok-transit.com/ -o /dev/null 2>&1 | grep -iE "< HTTP/2 103|< link"` should show a `103` line before the `200`. A 103 is not guaranteed on every request (Cloudflare skips it when the page is served before the lookup finishes), so a few tries may be needed. `check-live` verifies the headers, not the toggle.
7. **Google Maps Platform (opt-in only)** — enable Maps JavaScript API (the optional Google map), Places API (New) (search) and Static Maps API (the place card); create a browser key restricted to `https://bangkok-transit.com/*`, `https://www.bangkok-transit.com/*`, `http://localhost:*/*` and to those APIs; set daily quotas and a budget alert. Add `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` to Workers Builds and `.env.local`; without it the Google option is simply not offered in Settings. No Map ID is used (the map is a styled raster map, so Settings can switch Google's own names and the dark theme live); a leftover `NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID` build variable is unused and can be deleted. The Google map is billed per map load, so it is only ever loaded after a rider chooses it. The key is baked into the static export and is visible in the browser's Network tab and source (a browser key always is), so it must be treated as public. Checked 2026-11-12: the referrer restriction does stop *other websites* (Places and Static Maps both return 403 for a foreign origin), but it is not authentication - a script that sends `Referer: https://bangkok-transit.com/` is accepted, and Static Maps also accepts a request with no referrer at all. The real protection is therefore the **quota and the budget**: restrict the key to exactly Maps JavaScript API, Places API (New) and Maps Static API; set a low daily quota on each (Static Maps especially); keep a budget alert. Rotate the key in Google Cloud + Cloudflare if it is ever abused.

8. **Cloudflare Web Analytics** (optional, free) — enable it for `bangkok-transit.com` in the dashboard. The beacon is injected at the edge and `public/_headers` already allows `static.cloudflareinsights.com` / `cloudflareinsights.com`, so no build change is needed. Cookieless: it reports page views, referrers, Core Web Vitals and installs, not identities. Use it to see which stations/routes people open and where searches fail; do not add a client-side analytics bundle.
9. **Report intake** (optional) — deploy `cloudflare/report` (bucket `bangkok-transit-reports`, custom domain `reports.bangkok-transit.com`), add a Cloudflare Rate Limiting rule (5/min per IP on `POST /report`), then set `NEXT_PUBLIC_REPORT_URL=https://reports.bangkok-transit.com` in Workers Builds. Without the variable the report sheet only copies/emails/saves, exactly as before. See `cloudflare/report/README.md`.
10. **Upstream relay** — `ubuntu-server.tailbf681c.ts.net` is published by `sudo tailscale funnel --bg 8787` on the home server: Tailscale terminates TLS at the tailnet edge and proxies to `http://127.0.0.1:8787`, so there is no dashboard step, no inbound port and no tunnel to configure. `curl -s https://ubuntu-server.tailbf681c.ts.net/health` answers `{"ok":true}`. The worker's encrypted `RELAY_KEY` must equal `BTS_RELAY_KEY` in `/etc/bts-relay.env`. **Set the secret before deploying a poller that points at the relay**, or every poll is a `401` and the site reports live times unavailable. Install, key rotation and moving the relay are in `server/relay/README.md`.
11. **Outage alerts** — encrypted `ALERT_URL` on `bangkok-transit-poller`: any URL that accepts a `POST` with a plain-text body, i.e. an ntfy topic (`https://ntfy.sh/<your-topic>`). The poller posts only on a change of state — the first cycle that declares an outage, the first answer after it (with how many minutes it was out), and the first cycle where the relay refuses with `401`/`403` — so a four-hour outage is one notification, not hundreds. Without the variable no alert is attempted, which is why local runs and previews are quiet.

## Paid API (x402)

`https://bangkok-transit.com/api/v1` sells data to AI agents per call (design and rules: `docs/architecture.md#paid-api-x402`). Only `/api/*` runs a Worker; keep `assets.run_worker_first` in `wrangler.jsonc` exactly `["/api/*"]`.

**State today: TEST MODE.** `X402_NETWORK` is `eip155:84532` (Base Sepolia) and the facilitator is `https://x402.org/facilitator`, which is testnet-only. Payments are test USDC with no monetary value. The wallet that receives them is `X402_PAY_TO` in `wrangler.jsonc`; only the public address is in the repo, the private key never is.

Prices live in one table, `PAID_ENDPOINTS` in `lib/paid-api.ts` (arrivals $0.002, route $0.005, station $0.001, line $0.001). Change a price there; `public/openapi.json` and `llms.txt` are tested against it, so a mismatch fails CI.

**Check it by hand**

```bash
curl -s https://bangkok-transit.com/api/v1 | jq '{testnet: .payments.testnet, payTo: .payments.payTo, prices: [.endpoints[].price]}'
curl -si 'https://bangkok-transit.com/api/v1/route?from=N8&to=CEN' | head -12   # HTTP 402 + payment-required header, no data
```

`npm run check:live` asserts the same (the index is 200 with the prices; a paid route is 402, never 200).

**Try a real payment on the test network.** Use a throwaway key, never your wallet's. Get test ETH and test USDC for it from the Base Sepolia faucets (Circle's USDC faucet), then:

```ts
// npm i @x402/fetch @x402/evm viem   (in a scratch folder, not this repo)
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";
const client = new x402Client().register("eip155:*", new ExactEvmScheme(privateKeyToAccount(process.env.TEST_KEY as `0x${string}`)));
const res = await wrapFetchWithPayment(fetch, client)("https://bangkok-transit.com/api/v1/route?from=N8&to=A1");
console.log(res.status, await res.json(), res.headers.get("payment-response"));
```

A 200 plus a `payment-response` header with a transaction hash means the whole path works. The payment shows up on https://sepolia.basescan.org under your wallet address.

**Going live (real money) is a deliberate change, not a switch:**

1. Pick a **production facilitator**. The x402.org one does not support Base mainnet and will fail route setup if you only change the network. Options listed by x402: Coinbase's CDP facilitator (`https://api.cdp.coinbase.com/platform/v2/x402`, needs a CDP account and API key) or PayAI (`https://facilitator.payai.network`); read the provider's current terms and fees first. **Nothing here has been tested against a mainnet facilitator or with real money.**
2. If the facilitator needs an API key, add it as a Workers secret (`npx wrangler secret put FACILITATOR_API_KEY`), never in `wrangler.jsonc` or git, and pass auth headers in `worker/app.ts` (`HTTPFacilitatorClient({ createAuthHeaders })`, keyed `verify` / `settle` / `supported`). The code sends no facilitator auth today.
3. In `wrangler.jsonc` set `X402_NETWORK` to `eip155:8453` and `X402_FACILITATOR_URL` to the new facilitator. Check `https://bangkok-transit.com/api/v1` now says `testnet: false`.
4. Make one real small purchase yourself and confirm USDC arrives in your wallet.
5. **Check the data terms first.** Arrivals come from the API behind www.bts.co.th (the operator's own website feed, read only by the poller via `lib/bts-tta.ts`), which is not a published or licensed API. Selling data derived from it may be restricted or objected to, and this repo does not contain its terms. If in doubt, remove the `arrivals` entry from `PAID_ENDPOINTS` and its route in `worker/app.ts` (route planning and station/line facts come from this repo's own data).

**Protect the free tier (recommended, dashboard).** Every request to `/api/*`, including unpaid ones that just get a 402, is one Worker invocation; Cloudflare's free plan allows 100,000 a day and ~10 ms CPU each (a route search measured ~2 ms). Add a rate-limiting rule: Security → WAF → Rate limiting rules → expression `starts_with(http.request.uri.path, "/api/")`, e.g. 60 requests per minute per IP, action Block. Without it, someone hammering `/api/*` can use up the day's Worker requests; the rest of the site keeps working (static assets are not metered), but the paid API would stop until midnight UTC, or you move to the $5/month Workers plan.

**Failure behaviour.** Facilitator down or slow (10 s timeout): paid calls answer 503, serve nothing, charge nothing. Bad config (`X402_*` invalid): every `/api/*` route answers 503. Neither can ever serve paid data for free.

## Is it healthy?

```bash
npm run check:live
```

Prints the live document's state and exits non-zero on any problem. The same script runs every 30 minutes in GitHub Actions (`live-check.yml`); a failed run emails the repo owner. Scheduled workflows are disabled after 60 days without repo activity — re-enable from the Actions tab.

By hand:

```bash
curl -sD - -o /dev/null -H 'Origin: https://bangkok-transit.com' https://live.bangkok-transit.com/arrivals.json
curl -s https://live.bangkok-transit.com/arrivals.json | jq '{complete, status, poll}'
curl -s https://ubuntu-server.tailbf681c.ts.net/health   # {"ok":true} when the relay is up
# 405 means the host is up; the real poll is a POST with an encrypted body (lib/bts-tta.ts).
curl -s -o /dev/null -w '%{http_code}\n' https://www.ebm.co.th/mobapi-routemap/api/TTA/TrainTimeArrival
```

The document's fields:

- `status.state` — `ok`, `degraded` (some stations failing) or `down` (whole cycles failing; the poller is probing with backoff). `since`, `lastSuccessAt`, and `incidents` (last 10 outages with start/end) answer "since when?".
- `poll` — the last *written* poll: how many stations it tried, how many answered, and why each failure failed (`500`, `429`, `timeout`, `deadline`, `skipped`, `malformed`). While nothing changes (overnight, during an outage) the document isn't rewritten, so `poll.at` can be minutes old — that's expected.
- `complete` — clients fast-poll until this is true.

Poller logs (`console.warn("upstream failures")`, state transitions) are in the Cloudflare dashboard → Workers → `bangkok-transit-poller` → Logs (observability is enabled), or live with `npx wrangler tail` from `cloudflare/poller`.

## Runbook

| Symptom | Check | Fix |
| --- | --- | --- |
| "BTS live times are unavailable" in the app | `poll.lastError` / logs, then `curl -s https://ubuntu-server.tailbf681c.ts.net/health` | `{"ok":true}` but `403` from the upstream: the origin is refusing the home line's address (or changed again) — nothing to do but wait, or move the relay. `401`: `RELAY_KEY` ≠ `/etc/bts-relay.env`. No health answer: `systemctl status bts-relay tailscaled` on the home server (see `server/relay/README.md`). The poller recovers by itself on the first successful probe. |
| Times old everywhere, `status` ok, `poll.at` old during the day | Logs for errors; does the alarm exist? | The cron watchdog should re-arm within a minute. Redeploying the poller also restarts it. |
| `· last known` on every card | `poll.everyMs` in `arrivals.json` | Normal when `poll.at` is older than `everyMs` plus a minute or two: the client's freshness window is derived from the published cadence (about 3 min per station). After 01:15 no new poll is written until 04:45, so a whole night of `poll.at` is expected there; the cards answer from the timetable meanwhile. It is a fault only when `poll.at` is much older than that during service. |
| "Live times paused since 14:05" on a card | `poll.at` and `status` in `arrivals.json` | The feed has held the same reading for over an hour while the timetable says trains are running. That is an outage the alert should already have reported; check the relay and the upstream as in the row above. The card is deliberately not blank — it keeps the last real reading with its age until six hours pass. |
| No live times at all, console shows a CORS error | `check-live` (ACAO header count, exposed headers) | Remove any CORS policy from the R2 bucket; check the Transform Rule. |
| `check-live`: not edge-cached | `cf-cache-status` on `live.` | Restore the Cache Rule. |
| A deploy broke the site | Workers → `bangkok-transit` → Deployments | Roll back to the previous version there, then fix forward. |

## Preview, updates and performance

### The "new version" toast

The service worker no longer takes over mid-session. After a deploy, an open tab keeps the build it loaded and the app shows **"A new version is available"** with *Reload* once the new worker is waiting. This is normal, not an error.

- **Rider taps Reload**: the waiting worker activates and the page reloads into the new build.
- **Rider ignores it**: the old build keeps working; closing every tab of the app (or the next cold start) picks up the new worker. Nothing is lost and nothing is forced.
- **If a deploy seems stale**: check Workers → `bangkok-transit` → Deployments that the push actually built and deployed. A device can legitimately keep the old shell until the toast is accepted; a hard reload (Cmd/Ctrl-Shift-R) bypasses the worker for that load, but the next normal load is controlled again until the waiting worker activates.
- **If the toast never appears after a deploy**: hard reload once, then check DevTools → Application → Service Workers for a *waiting* worker. Private windows and "clear site data" remove the worker entirely; the next visit installs it afresh.

### Verifying `/v2`

`/v2` is the station-bottom-sheet preview, reachable by URL only and `noindex`; the classic `/` is unchanged. Once it is merged and deployed:

1. Open `https://bangkok-transit.com/v2` (and `/?from=N8&to=CEN` on `/v2` to carry a route).
2. Tap a station: the sheet should rise from the bottom with the same name, live times, Start and Destination actions.
3. Press browser back (Android) or swipe from the edge (iOS): the sheet closes, the route stays, and a second back leaves the page as expected.
4. Confirm `https://bangkok-transit.com/` still opens the classic popup card, and that `/v2` is not linked from `/` or the sitemap.
5. View source / DevTools: `/v2` must carry `noindex`; it must make no new origin request and add no server work.

It is a preview to **delete once the decision is made** (see `docs/architecture.md` → *Preview UI*): remove `app/v2/`, `components/v2/` and its copy, and leave the shared helpers alone. Do not link it from the app or add it to the sitemap while it exists.

### Triaging a performance-budget failure

The budget (`npm run test:perf`, also the CI `perf` job) runs `/` on Slow 4G with a 4x CPU throttle: LCP ≤ 6000 ms, CLS ≤ 0.1, JS transfer ≤ 600 KB. LCP lands on MapLibre's attribution because the map canvas is not LCP-eligible, so it effectively measures the map bundle arriving; measured runs are 4.4-5.0 s, and 6 s leaves room for CDP variance while still catching a real regression. The run prints `[perf] LCP … · CLS … · JS …` and attaches `performance-budget.json` with the list of `.js` files to the Playwright report.

1. Reproduce locally with `npm run test:perf` (it builds and serves `out/` through `wrangler dev`, like production). Compare the numbers with the failing CI run - if only CI fails and both attempts are close to budget, suspect runner noise before a regression.
2. **JS over budget**: use the attached list to find what grew. Common causes are a new client component imported into the home page instead of lazy-loaded, a second copy of a library (check for duplicate `maplibre`/`react` chunks), or a dependency added to the critical path. Fix by splitting or deferring - never by adding an API route, a server, or a paid plan (the cost rule).
3. **LCP over budget**: look for work now starting before the map paints (a new fetch at hydration, a blocking script, an extra font/sprite request). Anything that isn't needed for the first frame belongs behind `whenMapPainted()` or in a lazy chunk.
4. **CLS over budget**: a late-arriving element above the fold (banner, toast, install hint) that pushes the map or header. Reserve its space, or render it in a fixed overlay.
5. If the budget genuinely needs to change, change the constant in `e2e/performance.spec.ts` and the table in `docs/architecture.md` together, with the reason in the PR - never silently loosen one.

## Fare audit

`tests/fare-audit.test.ts` prices every ordered pair of stations (about 36,600 journeys, ~15 s) and fails on any rule violation (unpriced ride, rules raising a fare, discounts that do not add up, an unexplained difference between a journey and its reverse). Run it with `FARE_AUDIT_OUT=<dir> npx vitest run tests/fare-audit.test.ts` to also write `report.md`: which journeys get a transfer rate, and which changes between systems pay full price. `tests/fare-oracle.test.ts` compares the fares with operator tables copied as published into `data/fare-oracle/`.

What is checked against an operator's own table: SRT Red Line (all 78 pairs, srtet.co.th), the MRT Blue Line table (Royal Gazette via Thai PBS, in `fares.test.ts`), the Gold Line flat 17 baht, and each transfer rule in `data/fare-rules.json` against the operator's terms (ebm.co.th, nbm.co.th). What is not: the BTS, Yellow, Pink and Airport Rail Link pair tables come from OTP's Namtang feed and are not independently verified (btsc.co.th has no readable table), and the MRT Purple per-station table is published only as an image in the Royal Gazette, so the data (which has a lowest fare of 16, where the regulation says fares start at 14) is unverified until someone reads that table. Fix by adding the operator's table to `data/fare-oracle/` and a case to the oracle test.

Policy dates to watch: the Purple + Red 40-baht day cap ends 30 Nov 2026 (`red-purple-day-cap`; extend only on an operator notice); the 2027 joint ticket (`joint-ticket-2027`) is off until its regulation and interchange list are published; Pink → Purple at Nonthaburi Civic Center is off until an operator documents it. Discounts only apply with the same contactless (EMV) card, and the route sheet says so.

## Real-phone check: station alert sound and vibration

The automated matrix (`npm run test:alert`) proves the code unlocks, resumes and schedules the chime correctly on every phone profile, but a headless browser can't hear it. Before announcing a change to `lib/alert-output.ts`, `lib/use-stop-alert.ts` or the alert controls, try it on real phones (open the app, plan a route, switch on *Alert me near my stop*, expand the options, tap *Test sound*):

| Phone | Expect |
| --- | --- |
| iPhone, Safari, ringer switch on silent | Chime plays (the playback session overrides the switch). No vibration - iPhones don't offer it to web pages. |
| iPhone, Safari, ringer on | Chime plays at media volume. |
| iPhone, Chrome | Same as Safari. |
| iPhone, after locking and unlocking the screen, then tapping *Test sound* | Chime plays (suspended context resumes). |
| Android, Chrome, ringer on | Chime plays and the phone vibrates. |
| Android, Chrome, on vibrate/silent | Vibrates; chime follows media volume. |
| Android, Samsung Internet | Chime plays and the phone vibrates. |
| Any phone, media volume at zero | Nothing audible - the on-screen alert still shows; this is expected. |

If a phone is silent, first check media volume (not ringer volume), then Bluetooth routing, then open a page in the same browser that plays audio to rule out the device.

## Local

```bash
npm start                                   # build + serve out/ like production (port 8787)
cd cloudflare/poller && npm run dev         # poller with a local R2; GET /__scheduled fires the cron
NEXT_PUBLIC_ARRIVALS_URL=http://localhost:8800/arrivals.json npm run dev   # site against a local document
npx playwright install chromium webkit      # once: the alert matrix needs WebKit for iPhones
npm run test:alert -- --workers=3            # every phone profile; add --project=alert:iphone15-safari to run one
```
