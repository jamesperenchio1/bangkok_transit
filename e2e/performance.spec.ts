import { expect, test } from "@playwright/test";
import { liveDocument, serveArrivals } from "./fixtures";

/**
 * The performance budget for a first visit: the root is now the V2
 * journey-first app, so it is measured as a rider on a mid-range phone on
 * Slow 4G would first see it.
 *
 * Chromium only, through the DevTools protocol: 1.6 Mbps down / 750 kbps up /
 * 150 ms latency (Slow 4G) with the CPU slowed 4x. The page is loaded in a
 * fresh browser context with an empty HTTP cache, and measurement runs from
 * navigation until the V2 Home has painted its heading plus a short settle,
 * so post-paint work does not count against first paint.
 *
 * Budgets are deliberately loose - they are a regression guard, not a target:
 * LCP <= 6000 ms, CLS <= 0.1, JS transfer <= 600 KB. The V2 Home is lighter
 * than the classic map because MapLibre is not loaded until Explore; numbers
 * measured here are logged and attached to the report, so a failure shows how
 * far off it is.
 *
 * The whole spec is skipped unless PERF is set (`npm run test:perf`), because
 * throttling makes it several times slower than the rest of the suite. It runs
 * in the `desktop` project only: one Chromium viewport is the measurement, and
 * the phone profiles exist to test behaviour, not speed. Retried once and
 * serial because a cold cache and a busy CI runner occasionally produce a
 * one-off number; a real regression fails both attempts.
 */

const PERF = !!process.env.PERF;

const LCP_BUDGET_MS = 6_000;
const CLS_BUDGET = 0.1;
const JS_BUDGET_KB = 600;

/** Slow 4G as measured here, in bytes/second (CDP takes throughput, not bits). */
const SLOW_4G = {
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

type Metrics = {
  lcp: number;
  lcpElement: string;
  cls: number;
  jsKb: number;
  jsRequests: number;
  jsUrls: string[];
};

const INIT_SCRIPT = `(() => {
  const perf = { lcp: 0, lcpElement: "", cls: 0 };
  window.__perf = perf;
  const describe = (el) => {
    if (!el) return "";
    const cls = (el.getAttribute && el.getAttribute("class")) || "";
    const id = (el.id ? "#" + el.id : "");
    return el.tagName.toLowerCase() + id + (cls ? "." + cls.split(/\\s+/).slice(0, 2).join(".") : "");
  };
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        perf.lcp = entry.startTime;
        perf.lcpElement = describe(entry.element);
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        // Only unexpected movement counts: a shift the rider caused (opening a
        // sheet, typing) is not a layout-instability defect.
        if (!entry.hadRecentInput) perf.cls += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch {
    // A browser without these entry types reports zeros, and the budgets
    // still hold - there is nothing to measure.
  }
})();`;

test.describe.configure({ mode: "serial", retries: 1 });

test.skip(!PERF, "performance budget: run with PERF=1 (npm run test:perf)");

test("first load meets the performance budget on Slow 4G", async ({ page, browserName }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "measured on the desktop Chromium project only");
  test.skip(browserName !== "chromium", "CDP throttling is Chromium-only");
  // Throttling plus a cold cache: slow links are the point, so let it take its time.
  test.slow();
  test.setTimeout(180_000);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: SLOW_4G.latency,
    downloadThroughput: SLOW_4G.downloadThroughput,
    uploadThroughput: SLOW_4G.uploadThroughput,
    connectionType: "cellular3g",
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  // The live document is answered locally: the budget is about our assets, not
  // about a third-party host's latency on the day CI runs.
  await serveArrivals(page, liveDocument);
  await page.addInitScript(INIT_SCRIPT);

  await page.goto("/", { waitUntil: "domcontentloaded" });

  // The V2 Home has painted: its heading is on screen (the heading text is a
  // good LCP candidate and means the app chrome is visible). MapLibre is not
  // loaded on Home, so there is no map canvas to wait for.
  await page.waitForFunction(
    () => {
      const heading = document.querySelector(".v2-home h1");
      if (!heading) return false;
      const rect = heading.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    },
    null,
    { timeout: 120_000 },
  );

  // Let the last paint and any arrive-together chunks settle, without waiting
  // out post-paint work, which is deliberate and not part of first paint.
  await page.waitForTimeout(1_500);

  const metrics = await page.evaluate((): Metrics => {
    const observed = (window as unknown as { __perf?: { lcp: number; lcpElement: string; cls: number } }).__perf ?? {
      lcp: 0,
      lcpElement: "",
      cls: 0,
    };
    const js = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((entry) => {
      try {
        return /\.js$/.test(new URL(entry.name).pathname);
      } catch {
        return false;
      }
    });
    // transferSize is the wire cost; encodedBodySize is the same bytes when a
    // resource came from the cache or a worker (where transferSize is 0).
    const bytes = js.reduce((sum, entry) => sum + (entry.transferSize || entry.encodedBodySize), 0);
    return {
      lcp: Math.round(observed.lcp),
      lcpElement: observed.lcpElement,
      cls: Number(observed.cls.toFixed(3)),
      jsKb: Math.round(bytes / 1024),
      jsRequests: js.length,
      jsUrls: js.map((entry) => new URL(entry.name).pathname),
    };
  });

  const line = `[perf] LCP ${metrics.lcp} ms on <${metrics.lcpElement.toLowerCase()}> (budget ${LCP_BUDGET_MS}) · CLS ${metrics.cls} (budget ${CLS_BUDGET}) · JS ${metrics.jsKb} KB in ${metrics.jsRequests} files (budget ${JS_BUDGET_KB} KB)`;
  console.log(line);
  await testInfo.attach("performance-budget.json", {
    body: JSON.stringify({ ...metrics, budgets: { lcpMs: LCP_BUDGET_MS, cls: CLS_BUDGET, jsKb: JS_BUDGET_KB } }, null, 2),
    contentType: "application/json",
  });

  expect(metrics.lcp, `LCP ${metrics.lcp} ms exceeds ${LCP_BUDGET_MS} ms (Slow 4G, 4x CPU): ${line}`).toBeLessThanOrEqual(
    LCP_BUDGET_MS,
  );
  expect(metrics.cls, `CLS ${metrics.cls} exceeds ${CLS_BUDGET}: ${line}`).toBeLessThanOrEqual(CLS_BUDGET);
  expect(metrics.jsKb, `JS transfer ${metrics.jsKb} KB exceeds ${JS_BUDGET_KB} KB: ${line}`).toBeLessThanOrEqual(JS_BUDGET_KB);
});
