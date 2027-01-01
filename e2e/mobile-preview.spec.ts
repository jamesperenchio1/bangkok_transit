import { expect, forgiveNetworkErrors, liveDocument, serveArrivals, test } from "./fixtures";

test("saved stations and timetables survive an offline relaunch", async ({ page, context, problems }) => {
  const band = { from: "00:00", to: "24:00", every: [6] };
  await serveArrivals(page, () => ({
    ...liveDocument(),
    schedule: { CEN: { first: "05:30", last: "00:04", weekday: [band], holiday: [band] } },
  }));
  await page.goto("/v2");
  await page.getByRole("button", { name: /Search stations/ }).click();
  await page.getByRole("combobox").fill("siam");
  await page.getByRole("button", {name:/map and live times/}).click();
  const station = page.getByRole("dialog", { name: /Siam/ });
  await station.getByRole("button", { name: "Save station" }).click();
  await expect(station.getByRole("button", { name: "Save station" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForFunction(() => localStorage.getItem("bts:timetable:v1") && navigator.serviceWorker.controller);
  await context.setOffline(true);
  await expect(station.getByText("Scheduled every 6 min")).toBeVisible();
  await station.getByRole("button", { name:"Show station in Thai" }).click();
  await expect(page.locator(".driver-card")).toContainText("สยาม");
  await page.keyboard.press("Escape");
  await expect(station).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Destinations menu" }).click();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await page.getByRole("button", { name: /Siam.*CEN/ }).click();
  await expect(station.getByText("Scheduled every 6 min")).toBeVisible();
  await expect(station).not.toContainText("→ Kheha");
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  // The offline map can request uncached external tiles.
  forgiveNetworkErrors(problems);
});

test("Journey uses the platform towards Khu Khot and never the opposite one", async ({ page, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/v2?from=CEN&to=N2");
  await page.getByRole("button", { name: /View route/ }).click();
  const journey = page.getByRole("dialog", { name: /Route from Siam/ });
  await expect(journey).toBeVisible();
  await expect(journey.getByText(/Next arrival/)).toContainText(/3 min/);
  await expect(journey.getByText(/Next arrival/)).not.toContainText(/~2 min/);
  await page.keyboard.press("Escape");
  await expect(journey).not.toBeVisible();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await page.getByRole("button", { name: "Destinations menu" }).click();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Recent journeys")).toBeVisible();
  forgiveNetworkErrors(problems);
});

test("station actions hand off to one journey sheet and back returns to the map", async ({ page, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/v2");
  for (const [name, action] of [["Siam", "start"], ["Phaya Thai", "destination"]]) {
    await page.getByRole("button", { name: action === "start" ? /Search stations/ : /^To / }).click();
    await page.getByRole("combobox").fill(name);
    await page.getByRole("button", {name:/map and live times/}).click();
    await page.getByRole("button", { name: "Set " + name + " as " + action }).click();
  }
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: /Route from Siam to Phaya Thai/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /View route/ })).toBeVisible();
  forgiveNetworkErrors(problems);
});

test("a distant GPS fix never becomes a walking trip", async ({ page, context, problems }) => {
  await context.setGeolocation({ latitude: 12.59, longitude: 100.6, accuracy: 10 });
  await page.goto("/?near=1&to=N13");
  await expect(page.getByText(/far from the rail network/)).toBeVisible();
  await expect(page.locator(".bt-primary")).toBeVisible();
  await expect(page.locator("[data-trip-bar]")).not.toContainText("Kheha");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  forgiveNetworkErrors(problems);
});

test("offline map labels, airport transfer and GPS progress work together", async ({ page, context, problems }) => {
  await context.setGeolocation({latitude:13.745515, longitude:100.534605, accuracy:8});
  await page.goto("/");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(() => {
    const map = (window as unknown as { __map?: import("maplibre-gl").Map }).__map;
    const layer = "stations-label-layer";
    return map?.getLayer(layer) && map.queryRenderedFeatures({layers:[layer]}).some(f => f.properties?.code === "CEN");
  });
  await page.getByRole("button", { name: "Destinations menu" }).click();
  await page.getByRole("button", { name:"Airports" }).click();
  await page.getByRole("button", { name:/BKK/ }).click();
  const trip = page.getByRole("dialog", {name:/Route from Siam/});
  await expect(trip).toContainText("Change at Phaya Thai");
  await expect(trip).toContainText("1 change");
  await expect(page.locator(".diagram-track")).toContainText("Ratchathewi");
  await page.getByRole("button", {name:"Next line"}).click();
  await expect(page.locator(".diagram-track")).toContainText("Airport Rail Link");
  await page.getByRole("button", {name:"Previous line"}).click();
  await page.locator(".diagram-bar button").click();
  await expect(page.locator(".journey-diagram")).toHaveCount(0);
  await page.locator(".show-stops").click();
  await trip.getByRole("button", {name:"Start", exact:true}).click();
  await expect(trip).toContainText("2 stops to go");
  await context.setGeolocation({latitude:13.751931, longitude:100.531535, accuracy:8});
  await expect(trip).toContainText("1 stop to go");
  await expect(trip).toContainText("Next stop · Phaya Thai");
  await trip.getByRole("button",{name:"Next step"}).click();
  await trip.getByRole("button",{name:"Next step"}).click();
  await expect(trip.locator(".guidance")).toContainText("Airport Rail Link");
  await page.reload({waitUntil:"domcontentloaded"});
  await expect(trip.locator(".guidance")).toContainText("Airport Rail Link");
  await expect(page.locator(".diagram-track")).toContainText("Airport Rail Link");
  await trip.getByRole("button",{name:"End",exact:true}).first().click();
  expect(await page.evaluate(() => localStorage.getItem("bts:guidance:1"))).toBeNull();
  forgiveNetworkErrors(problems);
});
