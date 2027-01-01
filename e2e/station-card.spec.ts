import { stations } from "../data/stations";
import {
  agedArrivals,
  arrivalsFor,
  documentWith,
  downDocument,
  expect,
  failArrivals,
  forgiveNetworkErrors,
  liveDocument,
  MIDDAY,
  openStationCard,
  serveArrivals,
  test,
} from "./fixtures";

/**
 * The station card is the app's core promise: show what we know, honestly.
 * One test per state it can be in, each asserting what the rider reads.
 */

const SIAM = "CEN";
const FIVE_MIN = 5 * 60_000;

test.describe("station card states", () => {
  test("live: every known train in both directions, no staleness markers", async ({ page }) => {
    await serveArrivals(page, liveDocument);
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("→ Kheha")).toBeVisible();
    await expect(card.getByText("→ Khu Khot")).toBeVisible();
    const columns = card.locator("ul");
    await expect(columns).toHaveCount(2);
    await expect(columns.nth(0).getByRole("listitem")).toHaveCount(3);
    await expect(columns.nth(0).getByRole("listitem").first()).toContainText("2 min");
    await expect(columns.nth(1).getByRole("listitem").first()).toContainText("3 min");
    await expect(card.getByText(/Updated/)).toBeVisible();
    await expect(card).not.toContainText(/last known|as of/);
  });

  test("partial: shows only the trains we know - one train, one direction", async ({ page }) => {
    const reading = arrivalsFor(SIAM, [4]);
    reading.platforms[1].trains = []; // upstream listed nothing for the other direction
    await serveArrivals(page, () => documentWith(reading));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.locator("ul")).toHaveCount(1);
    await expect(card.getByRole("listitem")).toHaveCount(1);
    await expect(card.getByRole("listitem")).toContainText("4 min");
    await expect(card.getByText("→ Khu Khot")).toHaveCount(0);
    // The old dead-end message must not come back while a train is known.
    await expect(card).not.toContainText("No live arrivals");
  });

  test("expired readings cannot produce countdowns", async ({ page }) => {
    await page.clock.install({ time: MIDDAY });
    // 5 min old, trains 12 and 20 min after *that* moment -> ~7 and ~15 min from now.
    await serveArrivals(page, () => documentWith(agedArrivals(SIAM, FIVE_MIN)));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("Live times unavailable")).toBeVisible();
    await expect(card).not.toContainText("7 min");
  });

  test("only the current platform is shown", async ({ page }) => {
    const reading = arrivalsFor(SIAM, [4, 9]);
    const carriedFrom = new Date(Date.now() - 3.5 * 60_000).toISOString().replace("Z", "");
    reading.platforms[1] = { ...reading.platforms[1], trains: reading.platforms[1].trains.slice(0, 1), carried_from: carriedFrom };
    await serveArrivals(page, () => documentWith(reading));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("→ Kheha")).toBeVisible();
    await expect(card.getByText("→ Khu Khot")).toHaveCount(0);
  });

  test("not running: says so with the next service time, no doubled tilde", async ({ page }) => {
    const reading = { ...arrivalsFor(SIAM), service_active: false, next_service: "~05:30", platforms: [] };
    await serveArrivals(page, () => documentWith(reading));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("Not running — next ~05:30")).toBeVisible();
    await expect(card).not.toContainText("~~");
  });

  test("source down with nothing held: names the outage", async ({ page }) => {
    await page.clock.install({ time: MIDDAY });
    await serveArrivals(page, () => downDocument(MIDDAY.getTime()));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText(/BTS live times are unavailable/)).toBeVisible();
  });

  test("source down suppresses cached readings", async ({ page }) => {
    await page.clock.install({ time: MIDDAY });
    const down = downDocument();
    await serveArrivals(page, () => ({ ...documentWith(agedArrivals(SIAM, FIVE_MIN)), status: down.status }));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("BTS live times are unavailable")).toBeVisible();
    await expect(card).not.toContainText("7 min");
  });

  test("offline: current countdowns stop", async ({ page, context, problems }) => {
    await serveArrivals(page, () => documentWith(arrivalsFor(SIAM)));
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("→ Kheha")).toBeVisible();
    const beforeOffline = problems.length;
    await context.setOffline(true);
    await expect(card.getByText(/offline/)).toBeVisible();
    await expect(card.getByText("→ Kheha")).toHaveCount(0);
    forgiveNetworkErrors(problems, beforeOffline);
  });

  test("unreachable server before any data: says times are unavailable, not blank", async ({ page, problems }) => {
    await page.clock.install({ time: MIDDAY });
    await failArrivals(page);
    await page.goto("/");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText(/Live times unavailable$/)).toBeVisible();
    forgiveNetworkErrors(problems); // the refused requests are the scenario
  });

  test("a station with no live feed says so", async ({ page }) => {
    await serveArrivals(page, liveDocument);
    const noLive = stations.find((s) => !s.hasLiveArrivals)!;
    await page.goto("/");
    const card = await openStationCard(page, noLive.nameEn);
    await expect(card.getByText("No live data for this line")).toBeVisible();
    await expect(card.getByRole("button", { name: /start/i })).toBeVisible();
  });

  test("Thai: expired data is unavailable in Thai", async ({ page }) => {
    await page.clock.install({ time: MIDDAY });
    await serveArrivals(page, () => documentWith(agedArrivals(SIAM, FIVE_MIN)));
    await page.goto("/");
    await page.locator("[data-lang-toggle]").click();
    const card = await openStationCard(page, "siam");
    await expect(card.getByText("เวลาเรียลไทม์ไม่พร้อมใช้งาน")).toBeVisible();
    await expect(card).not.toContainText("Updated");
  });

  test("exits read the same on every surfaced station card", async ({ page, problems }) => {
    await serveArrivals(page, liveDocument);
    await page.goto("/");
    const withExits = await openStationCard(page, "Yaek Kor Por Aor");
    // The card used to print "Exits: Exit 1, Exit 2, Exit 3, Exit 4" as one
    // hard-coded English paragraph while the v2 sheet and station page spoke
    // a different language and layout. One row of data, one label, everywhere.
    await expect(withExits.getByText(/^Exits:$/)).toBeVisible();
    await expect(withExits.getByText("1–4", { exact: true })).toBeVisible();
    await expect(withExits).not.toContainText("Exit 1, Exit 2");
    forgiveNetworkErrors(problems);

    const noExits = await openStationCard(page, "Sai Yud");
    // A station OSM has no entrances for shows no exits row at all - not an
    // empty "Exits:" and not a neighbour's numbering.
    await expect(noExits).not.toContainText("Exits");
  });

  test("a station with no exits still gets a labelled landmark, not a stray sentence", async ({ page, problems }) => {
    await serveArrivals(page, liveDocument);
    await page.goto("/");
    const card = await openStationCard(page, "Asok");
    await expect(card.getByText(/^Nearby:$/)).toBeVisible();
    forgiveNetworkErrors(problems);
  });

  test("v2 sheet shows the same facts and can report an issue", async ({ page }) => {
    await serveArrivals(page, liveDocument);
    await page.goto("/v2");
    await page.getByRole("button", { name: /Search stations|ค้นหา/ }).click();
    await page.getByRole("combobox").fill("Yaek Kor Por Aor");
    await page.getByRole("button", { name: /map and live times/ }).click();
    const sheet = page.getByRole("dialog", { name: /Yaek Kor Por Aor/ });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText(/^Exits:$/)).toBeVisible();
    await expect(sheet.getByText("1–4", { exact: true })).toBeVisible();
    // The sheet shipped without the report affordance the popup has always had.
    await expect(sheet.getByText(/Something off\? Report it/)).toBeVisible();
  });

  test("3am: a next-day countdown is replaced by the service-hours message", async ({ page }) => {
    // 2026-01-16 03:00 Bangkok. Both the browser clock and the response's Date
    // header are pinned, because the app trusts the server clock over the
    // device's. Upstream claims service is active and lists tomorrow's first
    // trains 90+ minutes out; the timetable says the line has not started, so
    // the card must name the first train instead of counting down to it.
    const night = new Date("2026-01-15T20:00:00Z");
    await page.clock.install({ time: night });
    const reading = {
      ...arrivalsFor("N23", [121, 172, 200]),
      timestamp: "2026-01-15T20:00:00",
      server_time: night.toISOString(),
    };
    // The poller polls every five minutes overnight and says so, so a
    // five-minute-old reading is normal at 3am rather than "last known".
    const poll = {
      at: night.toISOString(),
      ms: 400,
      polled: 60,
      ok: 60,
      failed: {},
      everyMs: 5 * 60_000,
      quiet: true,
    };
    // Served through the in-page fetch, not page.route: the service worker can
    // answer arrivals.json where Playwright's routing cannot reach.
    await serveArrivals(page, () => ({ ...documentWith(reading), poll }));
    await page.goto("/");
    const card = await openStationCard(page, "Yaek Kor Por Aor");
    await expect(card.getByText(/Service has not started yet/)).toBeVisible();
    await expect(card).not.toContainText("121 min");
    // The freshness rule itself (a five-minute cadence must not be reported as
    // "last known") is pinned in tests/freshness.test.ts.
  });
});
