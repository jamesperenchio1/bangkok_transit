import { describe, expect, it } from "vitest";
import {
  JOURNEY_STALE_MS,
  JOURNEY_STORAGE_KEY,
  MAX_JOURNEY_STEPS,
  advanceJourney,
  backJourney,
  cancelJourney,
  clearStoredJourney,
  completeJourney,
  createJourneyStore,
  hydrateJourney,
  isJourneyExpired,
  sanitizeJourney,
  startJourney,
  writeJourney,
  type JourneyPlanRef,
} from "@/lib/v2/journey-store";
import type { StorageLike } from "@/lib/v2/storage";

class MemoryStorage implements StorageLike {
  data = new Map<string, string>();
  setItemError: unknown = null;
  getItemThrows = false;
  get length(): number {
    return this.data.size;
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.getItemThrows) throw new Error("blocked");
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    if (this.setItemError) throw this.setItemError;
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

function collectKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out.add(key);
      collectKeys(item, out);
    }
  }
  return out;
}

function expectNoKeys(value: unknown, forbidden: readonly string[]): void {
  const keys = collectKeys(value);
  for (const key of forbidden) expect(keys.has(key), `unexpected persisted key "${key}"`).toBe(false);
}

const plan: JourneyPlanRef = {
  planId: "plan-siam-to-chit-lom",
  origin: { code: "CEN", label: "Siam" },
  destination: { code: "E1", label: "Chit Lom" },
  stepCount: 3,
};

const HOUR = 60 * 60 * 1000;

describe("journey model and pure transitions", () => {
  it("starts an active journey at step 0 from plan identifiers", () => {
    const journey = startJourney(plan, 1_000_000)!;
    expect(journey).not.toBeNull();
    expect(journey).toMatchObject({
      planId: "plan-siam-to-chit-lom",
      origin: { code: "CEN", label: "Siam" },
      destination: { code: "E1", label: "Chit Lom" },
      stepCount: 3,
      stepIndex: 0,
      startedAt: 1_000_000,
      updatedAt: 1_000_000,
      status: "active",
      completedAt: null,
      cancelledAt: null,
    });
    expect(journey.id).toBeTruthy();
  });

  it("rejects invalid plans", () => {
    expect(startJourney({ ...plan, planId: "  " }, 1000)).toBeNull();
    expect(startJourney({ ...plan, stepCount: 0 }, 1000)).toBeNull();
    expect(startJourney({ ...plan, stepCount: MAX_JOURNEY_STEPS + 1 }, 1000)).toBeNull();
    expect(startJourney({ ...plan, stepCount: 1.5 }, 1000)).toBeNull();
    expect(startJourney({ ...plan, origin: { code: "BAD", label: "X" } }, 1000)).toBeNull();
    expect(startJourney({ ...plan, destination: { code: null, label: "  " } }, 1000)).toBeNull();
    expect(startJourney(plan, -5)).toBeNull();
  });

  it("advances, goes back and clamps at the ends without mutating the original", () => {
    const start = startJourney(plan, 1000)!;
    const step1 = advanceJourney(start, 2000);
    expect(step1.stepIndex).toBe(1);
    expect(step1.updatedAt).toBe(2000);
    expect(start.stepIndex).toBe(0);

    const step2 = advanceJourney(step1, 3000);
    expect(step2.stepIndex).toBe(2);
    expect(advanceJourney(step2, 4000)).toBe(step2);

    const back = backJourney(step2, 5000);
    expect(back.stepIndex).toBe(1);
    expect(back.updatedAt).toBe(5000);
    expect(backJourney(start, 6000)).toBe(start);

    // UpdatedAt never moves backwards if the clock is adjusted.
    expect(advanceJourney(step1, 500).updatedAt).toBe(2000);
  });

  it("completes and cancels only active journeys, with no further transitions", () => {
    const start = startJourney(plan, 1000)!;
    const completed = completeJourney(start, 5000);
    expect(completed).toMatchObject({
      status: "completed",
      completedAt: 5000,
      cancelledAt: null,
      updatedAt: 5000,
      stepIndex: 0,
    });
    expect(completeJourney(completed, 9000)).toBe(completed);
    expect(cancelJourney(completed, 9000)).toBe(completed);
    expect(advanceJourney(completed, 9000)).toBe(completed);
    expect(backJourney(completed, 9000)).toBe(completed);

    const cancelled = cancelJourney(start, 6000);
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledAt: 6000,
      completedAt: null,
      updatedAt: 6000,
    });
    expect(completeJourney(cancelled, 9000)).toBe(cancelled);
    expect(cancelJourney(cancelled, 9000)).toBe(cancelled);
  });

  it("expires active journeys after six hours and finished ones six hours after finishing", () => {
    const start = startJourney(plan, 1_000_000)!;
    expect(JOURNEY_STALE_MS).toBe(6 * HOUR);
    expect(isJourneyExpired(start, 1_000_000 + 6 * HOUR)).toBe(false);
    expect(isJourneyExpired(start, 1_000_000 + 6 * HOUR + 1)).toBe(true);

    // Advancing does not reset the six-hour active limit.
    const advanced = advanceJourney(start, 1_000_000 + 5 * HOUR);
    expect(isJourneyExpired(advanced, 1_000_000 + 6 * HOUR + 1)).toBe(true);

    const completed = completeJourney(start, 1_000_000 + 5 * HOUR);
    expect(isJourneyExpired(completed, 1_000_000 + 5 * HOUR + 6 * HOUR)).toBe(false);
    expect(isJourneyExpired(completed, 1_000_000 + 5 * HOUR + 6 * HOUR + 1)).toBe(true);

    const cancelled = cancelJourney(start, 1_000_000 + 2 * HOUR);
    expect(isJourneyExpired(cancelled, 1_000_000 + 2 * HOUR + 6 * HOUR)).toBe(false);
    expect(isJourneyExpired(cancelled, 1_000_000 + 2 * HOUR + 6 * HOUR + 1)).toBe(true);

    expect(isJourneyExpired(start, 1_000_000 + 60_000, 30_000)).toBe(true);
  });
});

describe("sanitizeJourney: strict validation, no live times", () => {
  it("strips live arrivals/ETAs and coordinates but keeps the plan and step", () => {
    const start = startJourney(plan, 1000)!;
    const polluted = {
      ...start,
      stepIndex: 1,
      etaSeconds: 120,
      arrivals: [{ minutes: 2, platform: "1" }],
      live: { next: 3 },
      origin: { ...start.origin, lat: 13.746, lon: 100.534 },
      destination: { ...start.destination, eta: 60 },
      lat: 13.7,
    };
    const clean = sanitizeJourney(polluted);
    expect(clean).not.toBeNull();
    expect(clean).toMatchObject({ stepIndex: 1, planId: plan.planId, status: "active" });
    expectNoKeys(clean, ["etaSeconds", "arrivals", "live", "lat", "lon", "eta"]);
    expect(clean!.origin).toEqual({ code: "CEN", label: "Siam" });
    expect(clean!.destination).toEqual({ code: "E1", label: "Chit Lom" });
  });

  it("rejects corrupt journey data and checks step bounds", () => {
    const valid = startJourney(plan, 1000)!;
    expect(sanitizeJourney(null)).toBeNull();
    expect(sanitizeJourney([])).toBeNull();
    expect(sanitizeJourney("junk")).toBeNull();
    expect(sanitizeJourney({ ...valid, id: "" })).toBeNull();
    expect(sanitizeJourney({ ...valid, planId: "  " })).toBeNull();
    expect(sanitizeJourney({ ...valid, stepIndex: -1 })).toBeNull();
    expect(sanitizeJourney({ ...valid, stepIndex: 3 })).toBeNull();
    expect(sanitizeJourney({ ...valid, stepCount: 0 })).toBeNull();
    expect(sanitizeJourney({ ...valid, startedAt: "yesterday" })).toBeNull();
    expect(sanitizeJourney({ ...valid, status: "paused" })).toBeNull();
    expect(sanitizeJourney({ ...valid, origin: { code: "BAD", label: "X" } })).toBeNull();

    // Completed/cancelled timestamps fall back to updatedAt and are normalised.
    expect(sanitizeJourney({ ...valid, status: "completed", updatedAt: 5000 })).toMatchObject({
      status: "completed",
      completedAt: 5000,
      cancelledAt: null,
    });
    expect(sanitizeJourney({ ...valid, status: "cancelled", updatedAt: 5000 })).toMatchObject({
      status: "cancelled",
      cancelledAt: 5000,
      completedAt: null,
    });
    expect(sanitizeJourney({ ...valid, status: "active", completedAt: 5000 })).toMatchObject({
      completedAt: null,
      cancelledAt: null,
    });
  });
});

describe("journey persistence and safe hydration", () => {
  it("writes and restores a journey through the versioned V2 key", () => {
    const storage = new MemoryStorage();
    const journey = advanceJourney(startJourney(plan, 1000)!, 2000);
    expect(writeJourney(journey, storage)).toEqual({ ok: true });
    expect(storage.data.has(JOURNEY_STORAGE_KEY)).toBe(true);
    expect(JOURNEY_STORAGE_KEY).toBe("bts:v2:journey");
    expect(JSON.parse(storage.data.get(JOURNEY_STORAGE_KEY)!)).toMatchObject({ version: 1 });

    expect(hydrateJourney(storage, 3000)).toEqual({ journey, status: "restored" });
    expect(clearStoredJourney(storage)).toBe(true);
    expect(hydrateJourney(storage, 3000)).toEqual({ journey: null, status: "empty" });
  });

  it("never trusts live times stored by a tampered or legacy entry", () => {
    const storage = new MemoryStorage();
    const journey = startJourney(plan, 1000)!;
    storage.data.set(
      JOURNEY_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        data: {
          ...journey,
          stepIndex: 2,
          etaSeconds: 999,
          arrivals: [{ minutes: 1 }],
          live: true,
        },
      }),
    );
    const hydrated = hydrateJourney(storage, 2000);
    expect(hydrated.status).toBe("restored");
    expect(hydrated.journey).toMatchObject({ stepIndex: 2, planId: plan.planId });
    expectNoKeys(hydrated.journey, ["etaSeconds", "arrivals", "live", "lat", "lon", "eta"]);
    // Only the plan/step survives; live values are not carried over.
    expect(hydrated.journey!.stepIndex).toBe(2);
    expect(hydrated.journey!.origin).toEqual({ code: "CEN", label: "Siam" });
  });

  it("discards corrupt, unsupported and expired entries safely", () => {
    const storage = new MemoryStorage();
    storage.data.set(JOURNEY_STORAGE_KEY, "{broken");
    const corrupt = hydrateJourney(storage, 1000);
    expect(corrupt).toEqual({ journey: null, status: "corrupt" });
    expect(storage.data.has(JOURNEY_STORAGE_KEY)).toBe(false);

    storage.data.set(JOURNEY_STORAGE_KEY, JSON.stringify({ version: 99, data: startJourney(plan, 1000) }));
    expect(hydrateJourney(storage, 2000)).toEqual({ journey: null, status: "corrupt" });
    expect(storage.data.has(JOURNEY_STORAGE_KEY)).toBe(false);

    storage.data.set(JOURNEY_STORAGE_KEY, JSON.stringify({ version: 1, data: { ...startJourney(plan, 1000), stepIndex: 99 } }));
    expect(hydrateJourney(storage, 2000)).toEqual({ journey: null, status: "corrupt" });
    expect(storage.data.has(JOURNEY_STORAGE_KEY)).toBe(false);

    const journey = startJourney(plan, 1_000_000)!;
    writeJourney(journey, storage);
    const expired = hydrateJourney(storage, 1_000_000 + 6 * HOUR + 1);
    expect(expired).toEqual({ journey: null, status: "expired" });
    expect(storage.data.has(JOURNEY_STORAGE_KEY)).toBe(false);

    storage.getItemThrows = true;
    expect(hydrateJourney(storage, 1000)).toEqual({ journey: null, status: "unavailable" });
    expect(hydrateJourney(null, 1000)).toEqual({ journey: null, status: "unavailable" });
  });

  it("rejects invalid writes without touching storage", () => {
    const storage = new MemoryStorage();
    const invalid = { ...startJourney(plan, 1000)!, stepIndex: 99 };
    expect(writeJourney(invalid, storage)).toEqual({ ok: false, reason: "invalid" });
    expect(storage.data.size).toBe(0);
    expect(clearStoredJourney(null)).toBe(false);
  });

  it("persists each transition through createJourneyStore and survives quota failures", () => {
    const storage = new MemoryStorage();
    const store = createJourneyStore(storage);
    expect(store.hydrate(1000)).toEqual({ journey: null, status: "empty" });

    const started = store.start(plan, 1000)!;
    expect(started.stepIndex).toBe(0);
    expect(store.hydrate(2000).journey).toEqual(started);

    const advanced = store.advance(3000)!;
    expect(advanced.stepIndex).toBe(1);
    expect(store.hydrate(3500).journey).toMatchObject({ stepIndex: 1, updatedAt: 3000 });

    const back = store.back(4000)!;
    expect(back.stepIndex).toBe(0);
    // Back at step 0 is a no-op and leaves the stored journey unchanged.
    expect(store.back(4500)).toEqual(back);

    const completed = store.complete(5000)!;
    expect(completed.status).toBe("completed");
    expect(store.hydrate(6000).journey).toMatchObject({ status: "completed", completedAt: 5000 });

    // Finished journeys cannot advance/cancel.
    expect(store.cancel(7000)).toEqual(completed);

    expect(store.start(plan, 8000)).not.toBeNull();
    const cancelled = store.cancel(9000)!;
    expect(cancelled.status).toBe("cancelled");

    // Expired stored journey is not returned and is cleared.
    store.start(plan, 10_000_000)!;
    expect(store.advance(10_000_000 + 6 * HOUR + 1)).toBeNull();
    expect(store.hydrate(10_000_000 + 6 * HOUR + 2)).toEqual({ journey: null, status: "empty" });

    // Quota failure still lets the trip continue in memory this visit.
    storage.setItemError = Object.assign(new Error("full"), { name: "QuotaExceededError" });
    const unpersisted = store.start(plan, 20_000_000);
    expect(unpersisted).not.toBeNull();
    expect(store.hydrate(20_000_001)).toEqual({ journey: null, status: "empty" });
    expect(store.advance(20_000_002)).toBeNull();

    expect(store.clear()).toBe(true);
  });
});
