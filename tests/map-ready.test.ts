import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("whenMapPainted", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
  });
  afterEach(() => vi.useRealTimers());

  it("waits for the map, then lets the rest of the page start", async () => {
    const { markMapPainted, whenMapPainted } = await import("@/lib/map-ready");
    const started = vi.fn();
    void whenMapPainted().then(started);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(started).not.toHaveBeenCalled();
    markMapPainted();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("does not hold live times back for good if the map never goes idle", async () => {
    const { whenMapPainted } = await import("@/lib/map-ready");
    const started = vi.fn();
    void whenMapPainted(8_000).then(started);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(started).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("answers at once if the map has already painted", async () => {
    const { markMapPainted, whenMapPainted } = await import("@/lib/map-ready");
    markMapPainted();
    markMapPainted();
    const started = vi.fn();
    void whenMapPainted().then(started);
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("waits for the replacement map after the old one is torn down", async () => {
    const { markMapPainted, resetMapPainted, whenMapPainted } = await import("@/lib/map-ready");
    markMapPainted();
    resetMapPainted();
    const started = vi.fn();
    void whenMapPainted().then(started);
    await vi.advanceTimersByTimeAsync(7_000);
    expect(started).not.toHaveBeenCalled();
    markMapPainted();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveBeenCalledTimes(1);
  });

  it("keeps waiters across a reset until the fresh map paints", async () => {
    const { markMapPainted, resetMapPainted, whenMapPainted } = await import("@/lib/map-ready");
    const started = vi.fn();
    void whenMapPainted(8_000).then(started);
    resetMapPainted();
    await vi.advanceTimersByTimeAsync(7_000);
    expect(started).not.toHaveBeenCalled();
    markMapPainted();
    await vi.advanceTimersByTimeAsync(0);
    expect(started).toHaveBeenCalledTimes(1);
  });
});

describe("claimContextLossReload", () => {
  function memoryStorage() {
    const data = new Map<string, string>();
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
    };
  }

  it("allows one automatic reload per rolling window", async () => {
    vi.resetModules();
    const { claimContextLossReload, CONTEXT_LOSS_RELOAD_WINDOW_MS } = await import("@/lib/map-ready");
    const storage = memoryStorage();
    expect(claimContextLossReload(1_000, storage)).toBe(true);
    expect(claimContextLossReload(2_000, storage)).toBe(false);
    expect(claimContextLossReload(1_000 + CONTEXT_LOSS_RELOAD_WINDOW_MS, storage)).toBe(true);
  });

  it("fails closed when there is no usable storage", async () => {
    vi.resetModules();
    const { claimContextLossReload } = await import("@/lib/map-ready");
    expect(claimContextLossReload(1_000, null)).toBe(false);
  });
});
