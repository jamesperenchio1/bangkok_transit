// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { hasSavedMap, OFFLINE_DONE_KEY } from "@/lib/offline-warm";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("invalidates the completion marker when even one map resource has been evicted", async () => {
  const urls = ["https://tiles.openfreemap.org/style", "https://tiles.openfreemap.org/tile"];
  localStorage.setItem(OFFLINE_DONE_KEY, String(Date.now()));
  localStorage.setItem(OFFLINE_DONE_KEY + ":resources", JSON.stringify(urls));
  vi.stubGlobal("caches", { open: async () => ({ keys: async () => urls.map(url => ({ url })) }) });
  expect(await hasSavedMap(OFFLINE_DONE_KEY)).toBe(true);
  urls.pop();
  expect(await hasSavedMap(OFFLINE_DONE_KEY)).toBe(false);
  expect(localStorage.getItem(OFFLINE_DONE_KEY)).toBeNull();
});
