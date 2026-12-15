import AxeBuilder from "@axe-core/playwright";
import { expect, forgiveNetworkErrors, liveDocument, serveArrivals, test } from "./fixtures";

/**
 * The V2 preview is deliberately separate from the classic app: it runs the
 * local planner, saves its state under bts:v2:* and makes no network request
 * for live data. These checks cover the whole commuter loop rather than one
 * component at a time.
 */
test.describe("V2 journey-first preview", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("plan, compare, start and resume a journey without reloading or losing it", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("/v2");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();

    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();

    await expect(page.getByText("Siam → Asok")).toBeVisible();
    await expect(page.getByText("Fastest")).toBeVisible();
    await page.getByText("Fastest").click();

    await expect(page.getByRole("heading", { name: "Route steps" })).toBeVisible();
    await expect(page.getByText("Board toward Kheha")).toBeVisible();
    await page.getByRole("button", { name: "Start journey" }).click();

    await expect(page.getByText("Step 1 of").first()).toBeVisible();
    await page.getByRole("button", { name: "Next step" }).click();
    await expect(page.getByText(/Ride 4 stops/).first()).toBeVisible();

    // A reload must keep the journey at the confirmed step, never trust old
    // live data, and keep the user on the resume card rather than Home.
    await page.reload();
    await expect(page.getByText("Active journey")).toBeVisible();
    await expect(page.getByText("Resume journey")).toBeVisible();
    await page.getByRole("button", { name: "Resume journey" }).click();
    await expect(page.getByText("Step 2 of")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("Home, plan comparison and active journey have no axe violations", async ({ page }) => {
    const audit = async () => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
    };

    await page.goto("/v2");
    await audit();

    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();
    await audit();

    await page.getByText("Fastest").click();
    await page.getByRole("button", { name: "Start journey" }).click();
    await expect(page.getByRole("button", { name: "Next step" })).toBeVisible();
    await audit();
  });

  test("browser back steps through the planner instead of leaving the app", async ({ page }) => {
    await page.goto("/v2");
    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();
    await page.getByText("Fastest").click();
    await expect(page.getByRole("heading", { name: "Route steps" })).toBeVisible();

    await page.goBack();
    await expect(page.getByText("Choose a route").first()).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/v2");
  });

  test("station journeys become shareable URLs and reload straight into the planner", async ({ page }) => {
    await page.goto("/v2");
    await page.getByRole("combobox", { name: "From", exact: true }).fill("Siam");
    await page.getByRole("option", { name: /^Siam.*Station/ }).first().click();
    await page.getByRole("combobox", { name: "To", exact: true }).fill("Asok");
    await page.getByRole("option", { name: /^Asok.*Station/ }).first().click();
    await page.getByRole("button", { name: "Find routes" }).click();
    await expect(page.getByText("Choose a route").first()).toBeVisible();
    await expect
      .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
      .toEqual({ from: "CEN", to: "E4" });

    await page.reload();
    await expect(page.getByText("Choose a route").first()).toBeVisible();
    await expect(page.getByText("Siam → Asok").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^To: Asok/ })).toHaveCount(0);
  });

  test("nearby stations are not fetched until the rider asks for them", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem("bts:v2:favorites");
      localStorage.removeItem("bts:v2:recents");
      localStorage.removeItem("bts:v2:active");
    });
    await page.goto("/v2");
    await expect(page.getByRole("button", { name: /Use my location/ })).toBeVisible();
    await expect(page.getByText(/km away|m away/)).toHaveCount(0);
    await page.getByRole("button", { name: /Use my location/ }).click();
    await expect(page.locator(".v2-nearby-name").first()).toBeVisible();
  });

  test("Explore switches between map and network, and a list station opens its map card", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto("/v2");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    // Home must not instantiate MapLibre; the map chunk is Explore-only.
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(0);

    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Explore" })).toBeVisible();

    // Map is the default view: canvas (hidden from the a11y tree) and zoom
    // controls appear, and there is exactly one map instance.
    const map = page.locator(".v2-explore-map-canvas");
    const canvas = map.locator(".maplibregl-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("aria-hidden", "true");
    await expect(map.locator(".maplibregl-ctrl-zoom-in")).toBeVisible();
    await expect(map.locator(".maplibregl-ctrl-zoom-out")).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(1);

    // Switching to Network tears the map down; switching back builds one map.
    await page.getByRole("button", { name: "Network", exact: true }).click();
    await expect(page.locator(".v2-network-card")).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(0);
    await page.getByRole("button", { name: "Map", exact: true }).click();
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(1);

    // Filtering updates the list; picking a station focuses the map and opens
    // the in-panel card rather than a MapLibre popup.
    await page.getByRole("searchbox", { name: "Filter stations" }).fill("Siam");
    await page.getByRole("button", { name: "Show on map: Siam", exact: true }).click();
    const card = page.locator(".v2-explore-station-card");
    await expect(card).toBeVisible();
    await expect(card.getByRole("heading", { name: "Siam" })).toBeVisible();
    await expect(card.locator(".v2-code").first()).toHaveText("CEN");
    await expect(page.locator(".maplibregl-popup")).toHaveCount(0);

    await card.getByRole("button", { name: "From: Siam", exact: true }).click();
    await expect(page.locator(".v2-selection-bar")).toContainText("Siam");
    await card.getByRole("button", { name: "Save place", exact: true }).click();
    await expect(card.getByRole("button", { name: "Remove from saved", exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("Explore map falls back to a plain rail network and offers Network view when the basemap fails", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    // Fail only the basemap style JSON; the app's own chunk, geometry and
    // glyph server stay reachable so the fallback style can draw.
    await page.route("https://tiles.openfreemap.org/styles/**", (route) => route.abort());

    await page.goto("/v2");
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.locator(".v2-explore-map-canvas .maplibregl-canvas")).toBeVisible();
    await expect(page.getByText(/map background isn't available/)).toBeVisible();

    await page.getByRole("button", { name: "Use network view" }).click();
    await expect(page.locator(".v2-network-card")).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(0);
    // The station list stays usable regardless of map failures.
    await expect(page.getByRole("searchbox", { name: "Filter stations" })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("BTS station cards show the shared live feed and other lines do not claim live times", async ({ page }) => {
    await serveArrivals(page, () => liveDocument());
    await page.goto("/v2");
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await page.getByRole("searchbox", { name: "Filter stations" }).fill("Siam");
    await page.getByRole("button", { name: "Show on map: Siam", exact: true }).click();

    const card = page.locator(".v2-explore-station-card");
    const live = card.locator(".v2-live");
    await expect(card.getByRole("heading", { name: "Siam" })).toBeVisible();
    await expect(live.getByText("Live arrivals", { exact: true })).toBeVisible();
    await expect(live.locator(".v2-live-pill")).toHaveText(/Live/i);
    await expect(live.locator(".v2-live-trains li").first()).toContainText(/min/);

    await page.getByRole("searchbox", { name: "Filter stations" }).fill("Chatuchak Park");
    await page.getByRole("button", { name: "Show on map: Chatuchak Park", exact: true }).click();
    await expect(card.getByRole("heading", { name: "Chatuchak Park" })).toBeVisible();
    await expect(card.getByText("No live data for this line")).toBeVisible();
    await expect(card.locator(".v2-live-pill")).toHaveCount(0);
  });

  test("V2 opens offline after one visit and can still reach a lazy screen", async ({ page, context, problems }) => {
    await page.goto("/v2");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The first load installs the worker; one controlled visit populates the
    // bounded runtime page chunk cache.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    const cutAt = problems.length;
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    await expect(page.getByText("Offline — routes, fares and saved trips still work.")).toBeVisible();

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete saved data", exact: true })).toBeVisible();
    forgiveNetworkErrors(problems, cutAt);
  });

  test("Settings deletes only this app's saved V2 data after confirmation", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "bts:v2:favorites:v1",
        JSON.stringify({
          version: 1,
          items: [{ id: "fav-siam", endpoint: { kind: "station", code: "CEN" }, addedAt: 1 }],
        }),
      );
      localStorage.setItem(
        "bts:v2:recent:v1",
        JSON.stringify({
          version: 1,
          items: [
            {
              id: "r1",
              from: { kind: "station", code: "CEN" },
              to: { kind: "station", code: "E4" },
              at: 1,
            },
          ],
        }),
      );
      localStorage.setItem("unrelated:key", "keep me");
    });

    await page.goto("/v2");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Delete saved data", exact: true }).click();

    const dialog = page.getByRole("dialog", { name: "Delete everything saved on this device?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete saved data", exact: true }).click();

    await expect(page.getByText("Saved data deleted.")).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => ({
          favorites: localStorage.getItem("bts:v2:favorites:v1"),
          recents: localStorage.getItem("bts:v2:recent:v1"),
          unrelated: localStorage.getItem("unrelated:key"),
        })),
      )
      .toEqual({ favorites: null, recents: null, unrelated: "keep me" });
  });
});
