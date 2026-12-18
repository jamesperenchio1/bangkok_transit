import { expect, test } from "./fixtures";

/**
 * The map failure path is tested without disabling service workers (Serwist's
 * registration code does not run in that artificial mode). Blocking the
 * basemap style at Chromium's network stack applies to worker fetches too, so
 * it reproduces a genuinely unavailable basemap instead of a blocked browser
 * feature.
 */
test.describe("V2 Explore map failure", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("falls back to a plain rail network and offers Network view when the basemap fails", async ({ page, context }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setBlockedURLs", { urls: ["*tiles.openfreemap.org/styles/*"] });

    await page.goto("/");
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.locator(".v2-explore-map-canvas .maplibregl-canvas")).toBeVisible();
    await expect(page.getByText(/map background isn't available/)).toBeVisible();

    await page.getByRole("button", { name: "Use network view" }).click();
    await expect(page.locator(".v2-network-card")).toBeVisible();
    await expect(page.locator(".maplibregl-canvas")).toHaveCount(0);
    await expect(page.getByRole("searchbox", { name: "Filter stations" })).toBeVisible();

    expect(errors).toEqual([]);
  });
});
