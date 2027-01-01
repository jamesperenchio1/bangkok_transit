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
  await page.getByRole("option").first().click();
  const station = page.getByRole("dialog", { name: /Siam/ });
  await station.getByRole("button", { name: "Save station" }).click();
  await expect(station.getByRole("button", { name: "Save station" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForFunction(() => localStorage.getItem("bts:timetable:v1") && navigator.serviceWorker.controller);
  await context.setOffline(true);
  await expect(station.getByText("Scheduled every 6 min")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await page.getByRole("button", { name: /CEN.*Siam/ }).click();
  await expect(station.getByText("Scheduled every 6 min")).toBeVisible();
  await expect(station).not.toContainText("→ Kheha");
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
  // The offline map can request uncached external tiles.
  forgiveNetworkErrors(problems);
});

test("Journey uses the platform towards Khu Khot and never the opposite one", async ({ page, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/v2?from=CEN&to=N2");
  await page.getByRole("button", { name: "Journey", exact: true }).click();
  const journey = page.getByRole("dialog", { name: /Route from Siam/ });
  await expect(journey).toBeVisible();
  await expect(journey.getByText(/Next arrival/)).toContainText(/3 min/);
  await expect(journey.getByText(/Next arrival/)).not.toContainText(/~2 min/);
  await page.keyboard.press("Escape");
  await expect(journey).not.toBeVisible();
  await page.getByRole("button", { name: "Saved", exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Recent journeys")).toBeVisible();
  forgiveNetworkErrors(problems);
});

test("station actions hand off to one journey sheet and back returns to the map", async ({ page, problems }) => {
  await serveArrivals(page, liveDocument);
  await page.goto("/v2");
  for (const [name, action] of [["Siam", "start"], ["Phaya Thai", "destination"]]) {
    await page.getByRole("button", { name: "Journey", exact: true }).click();
    await page.getByRole("combobox").fill(name);
    await page.getByRole("option").first().click();
    await page.getByRole("button", { name: "Set " + name + " as " + action }).click();
  }
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await expect(page.getByRole("dialog", { name: /Route from Siam to Phaya Thai/ })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Journey", exact: true })).toBeVisible();
  forgiveNetworkErrors(problems);
});
