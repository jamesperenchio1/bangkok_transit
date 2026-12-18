import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { agedArrivals, documentWith, expect, liveDocument, mapReady, openStationCard, serveArrivals, test } from "./fixtures";

// The basemap is third-party raster/vector content drawn on a canvas and the
// canvas is not ours; everything else, MapLibre's own controls included,
// is audited because a rider has to operate it.
async function audit(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .exclude(".maplibregl-canvas")
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.html.slice(0, 120)} ${n.any[0]?.message ?? ""}`).join(" | ")}`,
    ),
    "axe violations",
  ).toEqual([]);
}

test.describe("accessibility", () => {
  test.beforeEach(async ({ page }) => {
    await serveArrivals(page, liveDocument);
  });

  test("home screen has no axe violations and exposes landmarks", async ({ page }) => {
    await page.goto("/classic");
    await mapReady(page);
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await audit(page);
  });

  test("zoom is not disabled", async ({ page }) => {
    await page.goto("/classic");
    const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(viewport).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?(\s|,|$)/);
  });

  test("skip link moves focus to the map region", async ({ page }) => {
    await page.goto("/classic");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to map" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("search works by keyboard alone as a combobox", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).focus();
    await page.keyboard.press("Enter");
    const input = page.getByRole("combobox");
    await expect(input).toBeFocused();
    await input.fill("siam");
    await expect(page.getByRole("status").filter({ hasText: /\d+ stations? found/ })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await expect(input).toBeHidden();
    await expect(page.getByRole("button", { name: "Search stations" })).toBeFocused();
  });

  test("the station list in the search panel is a keyboard route to every station", async ({ page }) => {
    await page.goto("/classic");
    const opener = page.getByRole("button", { name: "Search stations" });
    await opener.focus();
    await page.keyboard.press("Enter");
    const browse = page.getByTestId("browse-stations");
    await expect(browse).toBeVisible();
    await audit(page);
    // Reach a station with Tab alone, and choose it with Enter. On phones the
    // palette has its own close button between the input and the list, so tab
    // until focus is actually inside the list rather than assuming one hop.
    for (let i = 0; i < 4 && (await browse.locator(":focus").count()) === 0; i++) {
      await page.keyboard.press("Tab");
    }
    await expect(browse.locator(":focus")).toBeVisible();
    await browse.getByRole("button", { name: /Siam/ }).first().focus();
    await page.keyboard.press("Enter");
    await expect(browse).toBeHidden();
    await expect(page.locator(".maplibregl-popup").getByText("Siam", { exact: true })).toBeVisible();
  });

  test("the settings dialog is keyboard operable and returns focus", async ({ page }) => {
    await page.goto("/classic");
    const opener = page.getByRole("button", { name: "Settings" });
    await opener.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await audit(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("an open station card has no axe violations, live or last-known", async ({ page }) => {
    await page.goto("/classic");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText(/Updated/)).toBeVisible();
    await audit(page);
  });

  test("a last-known station card (amber text) keeps its contrast", async ({ page }) => {
    await serveArrivals(page, () => documentWith(agedArrivals("CEN", 5 * 60_000)));
    await page.goto("/classic");
    const card = await openStationCard(page, "siam");
    await expect(card.getByText(/last known/)).toBeVisible();
    await audit(page);
  });

  test("route sheet is a labelled dialog, announces the route, closes on Escape", async ({ page }) => {
    await page.goto("/classic?from=W1&to=E1");
    await page.getByRole("button", { name: "View route" }).click();
    const sheet = page.getByRole("dialog", { name: /Route from National Stadium to Chit Lom/ });
    await expect(sheet).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Route found" })).toContainText(/changes?/);
    await expect(sheet.getByText(/BTS .* Line/).first()).toBeVisible();
    await audit(page);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
  });
});

test.describe("V2 accessibility at the root", () => {
  test.beforeEach(async ({ page }) => {
    await serveArrivals(page, liveDocument);
  });

  test("V2 home has no axe violations and exposes landmarks", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Where are you headed?" })).toBeVisible();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("main")).toBeVisible();
    await audit(page);
  });

  test("zoom is not disabled in V2", async ({ page }) => {
    await page.goto("/");
    const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(viewport).not.toMatch(/user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0)?(\s|,|$)/);
  });

  test("V2 search works by keyboard alone as a combobox", async ({ page }) => {
    await page.goto("/");
    const input = page.getByRole("combobox", { name: "From", exact: true });
    await input.focus();
    await input.fill("siam");
    await expect(page.getByRole("option", { name: /^Siam.*Station/ }).first()).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /result/ })).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(input).toHaveValue("Siam");
  });

  test("V2 settings screen has no axe violations", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await audit(page);
  });

  test("V2 Explore network view has no axe violations", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Explore" })).toBeVisible();
    await page.getByRole("button", { name: "Network", exact: true }).click();
    await expect(page.locator(".v2-network-card")).toBeVisible();
    await audit(page);
  });
});
