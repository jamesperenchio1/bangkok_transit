import { expect, forgiveNetworkErrors, mapReady, servePlaces, test } from "./fixtures";

const paragon = {
  id: "places/siam-paragon",
  displayName: { text: "Siam Paragon" },
  formattedAddress: "991 Rama I Rd, Pathum Wan, Bangkok",
  location: { latitude: 13.7467785, longitude: 100.534954 },
  types: ["shopping_mall", "point_of_interest"],
  primaryTypeDisplayName: { text: "Shopping mall" },
};

const centralWorld = {
  id: "places/central-world",
  displayName: { text: "Central World" },
  formattedAddress: "999/9 Rama I Rd, Pathum Wan, Bangkok",
  location: { latitude: 13.7466, longitude: 100.5393 },
  types: ["shopping_mall", "point_of_interest"],
  primaryTypeDisplayName: { text: "Shopping mall" },
};

test.use({ placesOnline: true, serviceWorkers: "block" });

test.describe("place search", () => {
  // With the service worker blocked (so the requests can be mocked) Serwist's
  // injected client code throws on a missing registration. That is an
  // artifact of blocking it, not of the app, so it is the one error forgiven.
  test.afterEach(({ problems }) => {
    const kept = problems.filter((p) => !p.includes("reading 'waiting'"));
    problems.splice(0, problems.length, ...kept);
  });

  test("finds a mall, shows its nearest station, and routes to it", async ({ page }) => {
    await servePlaces(page, [paragon]);
    await page.goto("/classic");
    await mapReady(page);
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("paragon");

    const option = page.getByRole("option", { name: /Siam Paragon/ });
    await expect(option).toBeVisible();
    await option.click();

    const card = page.locator(".maplibregl-popup");
    await expect(card.getByText("Siam Paragon")).toBeVisible();
    await expect(card.getByText(/Nearest station/)).toContainText("Siam");
    await card.getByRole("button", { name: /Set .* as destination/ }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("to")).toBe("CEN");
  });

  test("picks the station that gets there soonest, and walks the rest", async ({ page }) => {
    await servePlaces(page, [centralWorld]);
    // Starting at National Stadium (W1): Chit Lom is the nearest station to
    // Central World (490 m), but Siam is two stops away and the walk is only
    // 31 m longer. Comparing "ride + walk" must pick Siam anyway.
    await page.goto("/classic?from=W1");
    await mapReady(page);
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("central");
    await page.getByRole("option", { name: /Central World/ }).click();

    const card = page.locator(".maplibregl-popup");
    const stationLine = card.locator("p").filter({ hasText: /Station:/ });
    await expect(stationLine).toContainText("Station");
    await expect(stationLine).toContainText("Siam");

    await card.getByRole("button", { name: /Set .* as destination/ }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("to")).toBe("CEN");

    // The ride's last station is Siam; the trip ends at the place, so the
    // sheet names it and counts the walk.
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("Central World").first()).toBeVisible();
    // Two walks can match: a walking transfer between stations and the final
    // walk to the place. The final walk is rendered last.
    await expect(sheet.getByText(/Walk \d+ m from the previous station/).last()).toBeVisible();
  });

  test("can be switched off: no request is made", async ({ page }) => {
    let calls = 0;
    await page.route("https://places.googleapis.com/**", (route) => {
      calls++;
      return route.fulfill({ json: { places: [] } });
    });
    await page.goto("/classic");
    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: /^Place search/ }).click();
    await page.getByRole("switch", { name: "Search places online" }).click();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Search stations" }).click();
    // A nonsense query keeps this about the switch, not about whether the
    // bundled place index happens to know Siam Paragon.
    await page.getByRole("combobox").fill("zzzz-no-such-place");
    await expect(page.getByText("No stations found.").first()).toBeVisible();
    expect(calls).toBe(0);
  });

  test("a failing service says so and leaves station search working", async ({ page, problems }) => {
    await page.route("https://places.googleapis.com/**", (route) => route.abort());
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    // A query the bundled place index cannot answer, so the online lookup
    // (which is skipped when the bundle already fills the results) is made.
    await page.getByRole("combobox").fill("zzzz-no-such-place");
    await expect(page.getByText(/Place search unavailable/)).toBeVisible();
    // The browser logs the aborted request itself; that is the scenario.
    forgiveNetworkErrors(problems);
  });

  test("keeps Google results out of persisted recents, while bundled places may persist", async ({ page }) => {
    const googleOnly = {
      id: "places/google-only-recent",
      displayName: { text: "ZZ Google Only Place" },
      formattedAddress: "1 Somewhere, Bangkok",
      location: { latitude: 13.74, longitude: 100.53 },
      types: ["shopping_mall"],
      primaryTypeDisplayName: { text: "Shopping mall" },
    };
    await servePlaces(page, [googleOnly]);
    await page.goto("/classic");
    await mapReady(page);
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("zzgoogle");
    await page.getByRole("option", { name: /ZZ Google Only Place/ }).click();

    // Never written to localStorage, even though it is shown as a recent in memory.
    const storedAfterGoogle = await page.evaluate(() => localStorage.getItem("bts:search-recents:v1"));
    expect(storedAfterGoogle ?? "").not.toContain("ZZ Google Only Place");
    expect(storedAfterGoogle ?? "").not.toContain("places/google-only-recent");

    await page.getByRole("button", { name: "Search stations" }).click();
    await expect(page.getByText("Recent")).toBeVisible();
    await expect(page.getByRole("button", { name: /ZZ Google Only Place/ })).toBeVisible();
    await page.keyboard.press("Escape");

    // After a reload the Google recent is gone; a bundled local place stays.
    await page.reload();
    await mapReady(page);
    await page.getByRole("button", { name: "Search stations" }).click();
    await expect(page.getByText("ZZ Google Only Place")).toHaveCount(0);
    await page.getByRole("combobox").fill("emporium");
    await page.getByRole("option", { name: /Emporium/ }).first().click();
    const storedAfterLocal = await page.evaluate(() => localStorage.getItem("bts:search-recents:v1") ?? "");
    expect(storedAfterLocal).toContain("local:");
    expect(storedAfterLocal).not.toContain("ZZ Google Only Place");
  });
});
