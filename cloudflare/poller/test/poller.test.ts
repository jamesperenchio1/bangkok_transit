import { env } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArrivalsDocument } from "../../../lib/arrivals-document";
import { BATCH, DOCUMENT_KEY, PROBE } from "../src/schedule";
import { mockUpstream, ok, status, ttaFor } from "./helpers";

/**
 * The real ArrivalsPoller Durable Object, run in workerd with a local R2
 * bucket. Each test uses its own object name, so state never leaks between
 * tests; the upstream API is mocked.
 */

let n = 0;
const freshPoller = () => env.POLLER.get(env.POLLER.idFromName(`test-${++n}`));

async function published(): Promise<{ doc: ArrivalsDocument; cacheControl?: string; etag: string }> {
  const object = await env.LIVE.get(DOCUMENT_KEY);
  if (!object) throw new Error("nothing published");
  return { doc: await object.json(), cacheControl: object.httpMetadata?.cacheControl, etag: object.etag };
}

/** Arms the alarm far in the future so only runDurableObjectAlarm fires it. */
async function arm(stub: DurableObjectStub): Promise<void> {
  await runInDurableObject(stub, (_instance, state) => state.storage.setAlarm(Date.now() + 3_600_000));
}

/** Runs enough alarms for every station to have had one turn. */
async function sweep(stub: DurableObjectStub): Promise<void> {
  for (let i = 0; i < Math.ceil(60 / BATCH); i++) await runDurableObjectAlarm(stub);
}

async function nextAlarmIn(stub: DurableObjectStub): Promise<number> {
  return runInDurableObject(stub, async (_instance, state) => (await state.storage.getAlarm())! - Date.now());
}

// The poller sleeps overnight, so these run at the next Bangkok midday: ahead
// of the real clock, or alarms set from it would fire by themselves.
beforeEach(() => {
  const noon = new Date();
  noon.setUTCHours(5, 0, 0, 0);
  if (noon.getTime() <= Date.now()) noon.setUTCDate(noon.getUTCDate() + 1);
  vi.useFakeTimers({ toFake: ["Date"], now: noon });
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await env.LIVE.delete(DOCUMENT_KEY);
});

describe("ArrivalsPoller", () => {
  it("polls one batch per alarm and publishes a complete document after a full sweep", async () => {
    const calls = mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(calls).toHaveLength(BATCH);
    let { doc, cacheControl } = await published();
    expect(Object.keys(doc.arrivals)).toHaveLength(BATCH);
    expect(doc.complete).toBe(false);
    expect(cacheControl).toBe("public, max-age=0, s-maxage=2");
    expect(doc.status?.state).toBe("ok");

    for (let left = 60 - BATCH; left > 0; left -= BATCH) expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(calls).toHaveLength(60);
    expect(new Set(calls).size).toBe(60); // each alarm took stations not yet read
    ({ doc, cacheControl } = await published());
    expect(Object.keys(doc.arrivals)).toHaveLength(60);
    expect(doc.complete).toBe(true);
    expect(cacheControl).toBe("public, max-age=0, s-maxage=10, stale-if-error=300");
  });

  it("sends every poll to the configured upstream base, not the origin", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);
    await runDurableObjectAlarm(stub);

    // Production is configured for the Thai relay (wrangler.jsonc); a poll
    // that skipped it would be 403d by the origin in the real world.
    const relay = new URL(env.UPSTREAM_BASE).hostname;
    const hosts = vi
      .mocked(globalThis.fetch)
      .mock.calls.map(([input]) => new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).hostname);
    expect(hosts.length).toBeGreaterThan(0);
    expect(new Set(hosts)).toEqual(new Set([relay]));
  });

  it("is started by the cron watchdog when no alarm is set", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    expect(await runInDurableObject(stub, (_i, state) => state.storage.getAlarm())).toBeNull();
    await stub.ensureRunning();
    // The alarm is set for "now", so the first poll runs straight away. It is
    // run by hand: the pinned "now" is ahead of the scheduler's clock.
    expect(await nextAlarmIn(stub)).toBeLessThanOrEqual(0);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await published();
  });

  it("re-arms itself after every alarm", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);
    await runDurableObjectAlarm(stub);
    const delay = await nextAlarmIn(stub);
    expect(delay).toBeGreaterThan(0);
    expect(delay).toBeLessThanOrEqual(5 * 60_000);
  });

  it("stops sending requests in a cycle once upstream rate-limits", async () => {
    const calls = mockUpstream(status(429));
    const stub = freshPoller();
    await arm(stub);
    await runDurableObjectAlarm(stub);
    // Only the requests already in flight (one per concurrent worker) went out.
    expect(calls.length).toBeLessThanOrEqual(6);
    const { doc } = await published();
    const reasons = Object.values(doc.poll!.failed);
    expect(reasons).toContain("429");
    expect(reasons).toContain("skipped");
  });

  it("backs off to probing when the upstream is down, and recovers", async () => {
    let calls = mockUpstream(status(500));
    const stub = freshPoller();
    await arm(stub);

    await runDurableObjectAlarm(stub);
    expect((await published()).doc.status?.state).toBe("degraded");

    await runDurableObjectAlarm(stub);
    const down = await published();
    let doc = down.doc;
    const cacheControl = down.cacheControl;
    expect(doc.status?.state).toBe("down");
    expect(doc.status?.incidents[0]).toMatchObject({ end: null });
    expect(doc.complete).toBe(true); // nothing to wait for: clients stop fast-polling
    expect(cacheControl).toBe("public, max-age=0, s-maxage=30, stale-if-error=300");
    expect(await nextAlarmIn(stub)).toBeGreaterThan(15_000);

    vi.restoreAllMocks();
    calls = mockUpstream(status(500));
    await runDurableObjectAlarm(stub);
    expect(calls).toHaveLength(PROBE);

    vi.restoreAllMocks();
    mockUpstream(ok);
    await runDurableObjectAlarm(stub);
    doc = (await published()).doc;
    expect(doc.status?.state).toBe("ok");
    expect(doc.status?.incidents[0].end).not.toBeNull();
    expect(doc.status?.lastSuccessAt).not.toBeNull();
  });

  it("keeps a direction's older trains when a later reading lists none for it", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);
    await sweep(stub); // every station now has one reading, with a train

    vi.restoreAllMocks();
    // Upstream now answers for Siam with a platform that lists nothing - a
    // minute later, so it is the newer reading. `timestamp` is the moment the
    // poller received the reading (the payload's own `time` is minute-
    // resolution wall clock, not something the mapping trusts for ordering),
    // so the minute has to come from the clock.
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
    mockUpstream((code) => {
      if (code !== "CEN") return ok(code);
      const empty = ttaFor(code);
      empty.data.platform_list[0].train_list = [];
      return Response.json(empty);
    });
    await sweep(stub); // a full cycle: Siam is polled again

    later.mockRestore();
    const siam = (await published()).doc.arrivals.CEN;
    const platform = siam.platforms[0];
    expect(platform.trains).toHaveLength(1);
    // Re-timed to the newer reading (3 min from the old one -> ~2 from the new).
    expect(platform.trains[0].eta_minutes).toBeCloseTo(2, 0);
    expect(platform.carried_from).toBeTruthy();
    expect(siam.timestamp > platform.carried_from!).toBe(true);
  });

  it("doesn't rewrite the document when nothing changed", async () => {
    mockUpstream(status(500));
    const stub = freshPoller();
    await arm(stub);
    await runDurableObjectAlarm(stub);
    await runDurableObjectAlarm(stub); // now "down"
    const before = (await published()).etag;
    await runDurableObjectAlarm(stub); // still down, same content
    expect((await published()).etag).toBe(before);
  });

  it("stays complete across an eviction instead of reverting to filling", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);
    await sweep(stub);
    expect((await published()).doc.complete).toBe(true);

    await evictDurableObject(stub);
    await runDurableObjectAlarm(stub); // a new instance: its own `tried` is empty
    const { doc, cacheControl } = await published();
    expect(doc.complete).toBe(true);
    expect(cacheControl).toContain("s-maxage=10");
  });

  it("keeps readings and outage state across an eviction", async () => {
    mockUpstream(ok);
    const stub = freshPoller();
    await arm(stub);
    await runDurableObjectAlarm(stub);
    const firstBatch = Object.keys((await published()).doc.arrivals);

    vi.restoreAllMocks();
    mockUpstream(status(500));
    await runDurableObjectAlarm(stub);
    await runDurableObjectAlarm(stub);
    expect((await published()).doc.status?.state).toBe("down");

    await evictDurableObject(stub);
    await runDurableObjectAlarm(stub);
    const { doc } = await published();
    expect(doc.status?.state).toBe("down"); // health came back from storage
    expect(Object.keys(doc.arrivals)).toEqual(expect.arrayContaining(firstBatch)); // readings from R2
  });
});
