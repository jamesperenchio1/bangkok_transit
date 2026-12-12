import { defineConfig, devices } from "@playwright/test";
import { createHash } from "node:crypto";
import { alertDeviceProjects } from "./e2e/alert-devices";

/**
 * End-to-end tests against the real production build, served the way
 * Cloudflare serves it (`wrangler dev` serves out/ as Workers static assets
 * with public/_headers applied - so the CSP and caching headers are
 * exercised too). `scripts/e2e-server.mjs` starts it, and with
 * E2E_PREBUILT=1 (CI) it skips the build wrangler would otherwise repeat for
 * every shard. The live arrivals document is replaced per test with a fixture
 * (e2e/fixtures.ts); map tiles are real.
 *
 * Two kinds of project: `desktop` runs the suite, `mobile` runs the phone
 * layout spec only (everything else sets its own viewport where it matters,
 * and a second full pass caught nothing the first one did not), and the
 * `alert:*` projects (e2e/alert-devices.ts) run only the phone-by-phone
 * station-alert spec: iPhones first, then Android, then desktop.
 */
// One port per checkout. A shared port let a `wrangler dev` left running in
// another worktree answer for this one, so a run silently tested that
// worktree's build (or a half-replaced one, and the chunk hashes no longer
// matched). Hashing the directory keeps parallel checkouts apart.
const PORT = 8000 + (parseInt(createHash("sha1").update(process.cwd()).digest("hex").slice(0, 4), 16) % 1000);
const ALERT_DEVICES = /alert-devices\.spec\.ts$/;
const PHONE_LAYOUT = /mobile\.spec\.ts$/;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    // Bangkok, so "nearest station" has something to find.
    geolocation: { latitude: 13.7455, longitude: 100.5341 },
    permissions: ["geolocation"],
    locale: "en-US",
    timezoneId: "Asia/Bangkok",
  },
  projects: [
    // Phones first: projects run in this order, so a phone failure shows first.
    ...alertDeviceProjects,
    { name: "mobile", testMatch: PHONE_LAYOUT, use: { ...devices["Pixel 7"] } },
    { name: "desktop", testIgnore: ALERT_DEVICES, use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: `node scripts/e2e-server.mjs ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 240_000,
    // Only reuse a server this checkout started: the port is derived from the
    // working directory, so anything answering here is ours.
    reuseExistingServer: !process.env.CI,
    // The app only offers online place search when a build-time key exists;
    // without one the mocks below would never see a request. A dummy key is
    // enough: the tests intercept the call before it leaves the browser.
    // E2E_PREBUILT (CI) is forwarded so scripts/e2e-server.mjs can skip the
    // build wrangler would otherwise run again for this shard.
    env: {
      NEXT_PUBLIC_GOOGLE_MAPS_API_KEY: "e2e-test-key",
      ...(process.env.E2E_PREBUILT ? { E2E_PREBUILT: process.env.E2E_PREBUILT } : {}),
    },
  },
});
