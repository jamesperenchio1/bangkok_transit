"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Hardware/gesture back closes the topmost open layer instead of leaving the
 * page. Android back and the iOS edge swipe both fire `popstate`, which is the
 * only navigation signal a static export can hook without a router.
 *
 * Layers nest (search over the route sheet), so there is one history entry per
 * open layer, tagged with its depth. The history is brought into line with the
 * stack *after* a render's effects have all run: closing one layer and opening
 * another in the same tap (search -> route) then reuses the entry. Calling
 * back() at once would arrive late and swallow the new layer's entry instead.
 */

type Layer = { id: string; close: () => void };

const stack: Layer[] = [];
let seq = 0;
let listening = false;
let scheduled = false;
/** A go() of ours is on its way; wait for it before touching history again. */
let going = false;

function depthOf(state: unknown): number {
  const depth = state && typeof state === "object" ? (state as Record<string, unknown>).__btsDepth : 0;
  return typeof depth === "number" ? depth : 0;
}

function sync() {
  scheduled = false;
  if (going) return;
  const depth = depthOf(window.history.state);
  if (stack.length < depth) {
    going = true;
    window.history.go(stack.length - depth);
    return;
  }
  for (let next = depth + 1; next <= stack.length; next++) {
    // Keep whatever state the app already put on this entry; HomeClient
    // rewrites the query string with replaceState and must preserve it.
    window.history.pushState({ ...(window.history.state ?? {}), __btsDepth: next }, "");
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(sync, 0);
}

function onPopState() {
  if (going) {
    going = false;
    sync();
    return;
  }
  // The rider went back: close every layer above the entry landed on.
  const depth = depthOf(window.history.state);
  while (stack.length > depth) stack.pop()?.close();
}

function listen() {
  if (typeof window === "undefined" || listening) return;
  listening = true;
  window.addEventListener("popstate", onPopState);
}

function release(id: string) {
  const at = stack.findIndex((layer) => layer.id === id);
  if (at < 0) return;
  stack.splice(at, 1);
  schedule();
}

/**
 * Keep a history entry while `open`, and call `onClose` when the user goes
 * back. Closing through the UI removes the entry too. `onClose` can safely be
 * called more than once.
 */
export function useBackLayer(open: boolean, onClose: () => void): void {
  // A lazy state initialiser gives each mounted layer a stable id without
  // touching a ref during render (which React 19's lint rejects).
  const [id] = useState(() => `bts-layer-${++seq}`);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    listen();
    stack.push({ id, close: () => closeRef.current() });
    schedule();
    // Also covers a layer unmounted while open: no tagged entry is left behind.
    return () => release(id);
  }, [open, id]);
}
