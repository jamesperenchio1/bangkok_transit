/**
 * "The network is on screen." The map component calls `markMapPainted()` once
 * its first view has finished drawing (the lines, the stations and the
 * basemap tiles for that view). Everything that is not the map - the live
 * arrivals poll, the offline-map download - waits on `whenMapPainted()`, so
 * on a slow connection the bytes go to the lines and the basemap first and the
 * rest follows.
 *
 * Kept out of the map's own module on purpose: that one pulls in all of
 * MapLibre, and the page must be able to wait on this without importing it.
 */

// One readiness latch for the map currently mounted. `resetMapPainted()` is
// called when that map is torn down (unmount, provider switch, Strict Mode's
// dev double-mount) so the next map starts from "not painted" instead of
// inheriting the previous map's answer.
let painted = false;
const waiters = new Set<() => void>();

/** Called by the map once its first view is drawn. Safe to call more than once. */
export function markMapPainted(): void {
  if (painted) return;
  painted = true;
  for (const resolve of [...waiters]) resolve();
  waiters.clear();
}

/**
 * Called when the map that painted (or was waiting to paint) is torn down.
 * Waiters that are already waiting stay waiting, so the fresh map (or the
 * timeout) still gets to answer them; only the stale "already painted"
 * shortcut is cleared.
 */
export function resetMapPainted(): void {
  painted = false;
}

/**
 * Resolves when the map has painted, or after `maxWaitMs`, whichever is
 * first. The cap matters: if the basemap host hangs, the map can stay "not
 * idle" for a long time, and live times must not wait forever behind it.
 */
export function whenMapPainted(maxWaitMs = 8_000): Promise<void> {
  if (painted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      waiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, maxWaitMs);
    waiters.add(finish);
  });
}

/** Automatic reloads allowed for a lost WebGL context in one rolling window. */
export const MAX_CONTEXT_LOSS_RELOADS = 1;
/** How long a context-loss reload counts towards the cap. */
export const CONTEXT_LOSS_RELOAD_WINDOW_MS = 10 * 60_000;
const CONTEXT_LOSS_RELOAD_KEY = "bts:map-context-reloads";

/**
 * Claims the one automatic page reload allowed after a WebGL context loss in
 * the rolling window. Fails closed (returns false) when sessionStorage is
 * missing or broken: without a record of earlier attempts a broken GPU could
 * reload the page forever, so the map shows its recovery state instead.
 */
export function claimContextLossReload(
  now = Date.now(),
  storage?: Pick<Storage, "getItem" | "setItem"> | null,
): boolean {
  try {
    const store = storage === undefined ? (typeof window !== "undefined" ? window.sessionStorage : null) : storage;
    if (!store) return false;
    const raw = store.getItem(CONTEXT_LOSS_RELOAD_KEY);
    const previous: unknown = raw ? JSON.parse(raw) : [];
    const attempts = Array.isArray(previous)
      ? previous.filter(
          (t): t is number =>
            typeof t === "number" && now - t >= 0 && now - t < CONTEXT_LOSS_RELOAD_WINDOW_MS,
        )
      : [];
    if (attempts.length >= MAX_CONTEXT_LOSS_RELOADS) return false;
    attempts.push(now);
    store.setItem(CONTEXT_LOSS_RELOAD_KEY, JSON.stringify(attempts));
    return true;
  } catch {
    return false;
  }
}
