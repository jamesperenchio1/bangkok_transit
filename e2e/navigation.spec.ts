import { expect, liveDocument, mapReady, serveArrivals, test } from "./fixtures";

test.describe("navigation and search", () => {
  test.beforeEach(async ({ page }) => {
    await serveArrivals(page, liveDocument);
  });

  test("a shared link opens straight into the route", async ({ page }) => {
    await page.goto("/classic?from=W1&to=E1");
    const hint = page.getByRole("banner").locator("p").first();
    await expect(hint).toContainText("National Stadium");
    await expect(hint).toContainText("Chit Lom");
    await page.getByRole("button", { name: "View route" }).click();
    await expect(page.getByRole("dialog", { name: /Route from National Stadium to Chit Lom/ })).toBeVisible();
  });

  test("when a line turned off for routes is in the way, the sheet says which and one tap puts it back", async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem("bts:settings:v1", JSON.stringify({ unusedLines: ["sukhumvit"], onlinePlaces: false })),
    );
    // Siam to Chit Lom is one Sukhumvit hop: with that line off there is no other way.
    await page.goto("/classic?from=CEN&to=E1");
    await page.getByRole("button", { name: "View route" }).click();
    const sheet = page.getByRole("dialog", { name: /Route from/ });
    await expect(sheet.getByText(/No route without BTS Sukhumvit Line/)).toBeVisible();
    await sheet.getByRole("button", { name: "Use BTS Sukhumvit Line for routes" }).click();
    await expect(sheet.getByText(/No route without/)).toHaveCount(0);
    await expect(sheet.getByRole("list").first()).toBeVisible();
    // The choice is remembered: the line is no longer off.
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("bts:settings:v1") ?? "{}").unusedLines))
      .toEqual([]);
  });

  test("garbage in the link is ignored, not a crash", async ({ page }) => {
    await page.goto("/classic?from=ZZZ&to=QQQ");
    await expect(page.getByRole("heading", { name: "Bangkok Transit" })).toBeVisible();
    await expect(page.getByText("Tap a station, then choose Start or Destination")).toBeVisible();
    await expect(page.getByRole("button", { name: "View route" })).toHaveCount(0);
    await mapReady(page);
  });

  test("the route is written to the URL as plain codes and removed when cleared", async ({ page }) => {
    await page.goto("/classic?from=W1&to=E1");
    await page.getByRole("button", { name: "Swap start and destination" }).click();
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ from: "E1", to: "W1" });
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect.poll(() => new URL(page.url()).search).toBe("");
  });

  test("search says so when nothing matches", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("zzzzqq");
    // Shown on screen and announced (a second, screen-reader-only copy).
    await expect(page.locator("p:not([role=status])", { hasText: "No stations found." })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "No stations found." })).toBeAttached();
    await expect(page.getByRole("option")).toHaveCount(0);
  });

  test("search forgives typos", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("siem");
    await expect(page.getByRole("option", { name: /^Siam/ }).first()).toBeVisible();
    await page.getByRole("combobox").fill("chatchak");
    await expect(page.getByRole("option", { name: /Chatuchak/ }).first()).toBeVisible();
  });

  test("search finds a station by its Thai name", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("สยาม");
    await expect(page.getByRole("option", { name: /Siam/ }).first()).toBeVisible();
  });

  test("search finds bundled places by Thai and English names", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("สยามพารากอน");
    await expect(page.getByRole("option", { name: /Siam Paragon/ }).first()).toBeVisible();
    await page.getByRole("combobox").fill("siam paragon");
    await expect(page.getByRole("option", { name: /Siam Paragon/ }).first()).toBeVisible();
  });

  test("malformed recents storage is sanitised without crashing", async ({ page }) => {
    await page.goto("/classic");
    // Valid JSON that is not an array used to throw while rendering/opening.
    await page.evaluate(() => localStorage.setItem("bts:search-recents:v1", JSON.stringify({ not: "an array" })));
    await page.reload();
    await page.getByRole("button", { name: "Search stations" }).click();
    await expect(page.getByText("Recent")).toHaveCount(0);

    await page.evaluate(() =>
      localStorage.setItem(
        "bts:search-recents:v1",
        JSON.stringify([
          null,
          "junk",
          { kind: "station", code: "NOT_A_STATION" },
          { kind: "place", place: { id: "places/google-legacy", name: "Google Legacy" } },
          { kind: "station", code: "CEN" },
          {
            kind: "place",
            place: {
              id: "local:osm-way-25505429",
              name: "Emporium",
              detail: "Near E5",
              kind: "Shopping mall",
              lat: 13.7300757,
              lon: 100.5688421,
            },
          },
        ]),
      ),
    );
    await page.reload();
    await page.getByRole("button", { name: "Search stations" }).click();
    await expect(page.getByText("Recent")).toBeVisible();
    await expect(page.getByRole("button", { name: /Emporium/ })).toBeVisible();
    await expect(page.getByText("Google Legacy")).toHaveCount(0);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("bts:search-recents:v1") ?? "null"));
    expect(stored).toEqual([
      { kind: "station", code: "CEN" },
      {
        kind: "place",
        place: {
          id: "local:osm-way-25505429",
          name: "Emporium",
          detail: "Near E5",
          kind: "Shopping mall",
          lat: 13.7300757,
          lon: 100.5688421,
        },
      },
    ]);
  });

  test("search picks the highlighted result with the keyboard", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("chit lom");
    // Wait for the list: the keys only mean something once there is a result
    // to highlight, and on a busy runner the panel is still filling in.
    const chitLom = page.getByRole("option", { name: /^Chit Lom/ });
    await expect(page.getByRole("option").first()).toContainText("Chit Lom");
    // The list also matches places from the bundled POI set ("Chitralada …"),
    // and those arrive from their own request, so the row under the highlight
    // is not fixed: one ArrowDown can land on a place, and the count when the
    // keys are pressed decides where it ends up. Down then Up always returns
    // to the first row - which the assertion above pinned to Chit Lom -
    // without caring how many results there are or which of them has arrived.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    await expect(chitLom).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect(page.locator(".maplibregl-popup").getByText("Chit Lom", { exact: true })).toBeVisible();
  });

  test("the search panel lists every station by line until you type, and closes on Escape", async ({ page }) => {
    await page.goto("/classic");
    const opener = page.getByRole("button", { name: "Search stations" });
    await opener.click();
    const browse = page.getByTestId("browse-stations");
    await expect(browse.getByText("All stations by line")).toBeVisible();
    await page.getByRole("combobox", { name: "Search stations" }).fill("siam");
    await expect(browse).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(browse).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("the search box is at least 16px, so iOS Safari does not zoom the page on focus", async ({ page }) => {
    await page.goto("/classic");
    await page.getByRole("button", { name: "Search stations" }).click();
    const size = await page
      .getByRole("combobox", { name: "Search stations" })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(16);
  });
});

test.describe("location denied", () => {
  test.use({ permissions: [] });

  test("says so, and the rest of the app still works", async ({ page }) => {
    await serveArrivals(page, liveDocument);
    await page.goto("/classic");
    // Location is user-initiated: opening the map must not prompt for it.
    await expect(page.getByText(/Location access denied/)).toHaveCount(0);
    await page.getByRole("button", { name: /Use my location|Center on my location/ }).click();
    await expect(page.getByText(/Location access denied/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Nearest:/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Search stations" }).click();
    await page.getByRole("combobox").fill("siam");
    await page.getByRole("option").first().click();
    await expect(page.locator(".maplibregl-popup").getByText("Siam", { exact: true })).toBeVisible();
  });
});
