import { expect, forgiveNetworkErrors, liveDocument, mapReady, serveArrivals, test } from "./fixtures";

/**
 * With no connection the app must still open, from the service worker's
 * precache, and everything except live times must keep working.
 */
test("opens and routes offline after one visit", async ({ page, context, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/classic");
  await mapReady(page);
  // The worker must be installed and in control for a reload to be served from it.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  const beforeOffline = problems.length;
  await context.setOffline(true);
  // A shared route link, never opened before: the shell is precached and
  // query strings are ignored, so it still loads.
  await page.goto("/classic?from=W1&to=E1");

  await expect(page.getByRole("heading", { name: "Bangkok Transit" })).toBeVisible();
  await expect(page.getByText("Offline — live times paused")).toBeVisible();
  await page.getByRole("button", { name: "View route" }).click();
  const sheet = page.getByRole("dialog", { name: /Route from National Stadium to Chit Lom/ });
  await expect(sheet.getByText(/2 stops · 1 change ·.*~\d+ min/)).toBeVisible();

  await page.getByRole("button", { name: "Search stations" }).click();
  await expect(page.getByTestId("browse-stations")).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByText("Offline — live times paused")).toBeHidden();

  // Going offline makes requests fail and the browser/MapLibre log each one:
  // that is the scenario, not a defect. Only console noise after this point
  // is forgiven; a page error or CSP violation still fails the test.
  forgiveNetworkErrors(problems, beforeOffline);
});

test("caches clean page URLs only and never caches query-string navigations", async ({ page, context, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/classic");
  await mapReady(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  // A content page that is not in the precache, visited with a clean URL and
  // then with a query string (a shared/tracking link).
  await page.goto("/stations/siam-cen");
  await expect(page.getByRole("heading", { name: "Siam station" })).toBeVisible();
  await page.goto("/stations/siam-cen?utm_source=shared");
  await expect(page.getByRole("heading", { name: "Siam station" })).toBeVisible();

  const entries = await page.evaluate(async () => {
    const out: { cache: string; url: string }[] = [];
    for (const name of await caches.keys()) {
      for (const req of await (await caches.open(name)).keys()) out.push({ cache: name, url: req.url });
    }
    return out;
  });
  const pageEntries = entries.filter((e) => e.cache.includes("navigation-pages"));
  expect(
    pageEntries.some((e) => new URL(e.url).pathname === "/stations/siam-cen" && new URL(e.url).search === ""),
    "the clean page is cached",
  ).toBe(true);
  expect(
    entries.filter((e) => e.url.includes("utm_source=shared")),
    "query-string navigation responses never enter any cache",
  ).toEqual([]);

  const beforeOffline = problems.length;
  await context.setOffline(true);
  // The clean page opened before is served from the bounded page cache.
  await page.goto("/stations/siam-cen");
  await expect(page.getByRole("heading", { name: "Siam station" })).toBeVisible();
  // The query-string variant was never cached: it gets the offline fallback
  // rather than a silently cached page.
  await page.goto("/stations/siam-cen?utm_source=shared");
  await expect(page.getByRole("heading", { name: "You're offline" })).toBeVisible();
  forgiveNetworkErrors(problems, beforeOffline);
});

test("map style and TileJSON revalidate through the network instead of staying pinned in the tile cache", async ({ page }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/classic");
  await mapReady(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await mapReady(page);

  const result = await page.evaluate(async () => {
    const urls = ["https://tiles.openfreemap.org/styles/liberty", "https://tiles.openfreemap.org/planet"];
    const names = await caches.keys();
    const metaName = names.find((n) => n.includes("openfreemap-metadata")) ?? null;
    if (!metaName) return { metaName, revalidated: false, metaEntries: 0, styleInOtherCache: false };
    const meta = await caches.open(metaName);
    // Seed a stale copy in exactly the cache the service worker reads.
    for (const url of urls) {
      await meta.put(
        url,
        new Response("STALE", { status: 200, headers: { "content-type": "application/json", date: new Date().toUTCString() } }),
      );
    }
    let revalidated = true;
    for (const url of urls) {
      const res = await fetch(url, { mode: "cors", credentials: "omit" });
      const text = await res.text();
      if (!res.ok || text === "STALE") revalidated = false;
      // NetworkFirst writes the refreshed copy in waitUntil, after the
      // response has resolved: give that write a moment to land.
      let cached = "";
      for (let i = 0; i < 40; i++) {
        cached = (await (await meta.match(url))?.text()) ?? "";
        if (cached && cached !== "STALE") break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      if (!cached || cached === "STALE") revalidated = false;
    }
    let styleInOtherCache = false;
    for (const name of names) {
      if (name === metaName) continue;
      const cache = await caches.open(name);
      if (await cache.match(urls[0])) styleInOtherCache = true;
    }
    return { metaName, revalidated, metaEntries: (await meta.keys()).length, styleInOtherCache };
  });

  expect(result.metaName, "metadata has its own bounded cache").toBeTruthy();
  expect(result.revalidated, "NetworkFirst replaced stale style/TileJSON and updated the cache").toBe(true);
  expect(result.styleInOtherCache, "style metadata is not stored alongside the tile cache").toBe(false);
  expect(result.metaEntries).toBeLessThanOrEqual(16);
});
