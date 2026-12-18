#!/usr/bin/env node
/**
 * BTS upstream relay — one small process on a Thai connection that forwards
 * the poller's requests to www.ebm.co.th.
 *
 * Why this exists: on 2026-12-12 the arrivals origin started answering a bare
 * `403 Forbidden` to every caller outside Thailand (Cloudflare included) while
 * still serving Thai addresses normally — the API itself never broke. The
 * Durable Object cannot change the network it egresses from, so the cheapest
 * fix that keeps the cost model intact is one constant-cost relay on a
 * residential Thai line, reached through the same Cloudflare Tunnel that
 * already publishes *.gingerbrosshop.com and which can also expose this port
 * publicly with `tailscale funnel`. The poller still makes every single
 * upstream call and still publishes the one shared document; only the last hop
 * moved.
 *
 * It is a *dumb* proxy on purpose:
 *  - no knowledge of the BTS encryption (bodies are opaque, forwarded as-is),
 *  - POST only, to `/api/<Area>/<Method>` on that one host, nothing else,
 *  - one shared key (`x-relay-key`), compared in constant time,
 *  - a hard global rate cap, so a leaked key can't turn the home line into an
 *    open proxy or get the ISP address banned,
 *  - bodies are never logged, and no request is ever cached.
 *
 * Deliberately dependency-free: it must keep running on a box nobody touches.
 *
 * Env: BTS_RELAY_KEY (required), BTS_RELAY_PORT (default 8787).
 */
import http from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";

const UPSTREAM = "https://www.ebm.co.th/mobapi-routemap";
/** Only the routes the poller (and the timetable refresh) uses. */
const ALLOWED_PATH = /^\/api\/[A-Za-z]+\/[A-Za-z]+$/;
const PORT = Number(process.env.BTS_RELAY_PORT ?? 8787);
const KEY = process.env.BTS_RELAY_KEY ?? "";
/** A poll body is a few hundred bytes; anything larger is not ours. */
const MAX_BODY_BYTES = 8 * 1024;
const UPSTREAM_TIMEOUT_MS = 8_000;
/** Global ceiling: our own use is ~21 requests a minute. */
const MAX_PER_MINUTE = 120;

if (KEY.length < 32) {
  console.error("BTS_RELAY_KEY must be set to at least 32 characters");
  process.exit(1);
}

const keyDigest = createHash("sha256").update(KEY).digest();

/** Fixed-window counter, reset on the minute. */
let windowStart = 0;
let windowCount = 0;
function overBudget(now) {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    windowCount = 0;
  }
  windowCount += 1;
  return windowCount > MAX_PER_MINUTE;
}

function authorized(header) {
  if (typeof header !== "string" || header.length === 0) return false;
  const digest = createHash("sha256").update(header).digest();
  return timingSafeEqual(digest, keyDigest);
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function forward(path, body, contentType, authKey) {
  const headers = { "content-type": contentType || "application/json" };
  // The TTA call is the only one that sends this; pass it through untouched.
  if (typeof authKey === "string" && authKey.length > 0) headers.Authkey = authKey;
  const res = await fetch(`${UPSTREAM}${path}`, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  return { status: res.status, type: res.headers.get("content-type") ?? "application/json", body: Buffer.from(await res.arrayBuffer()) };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://relay");

  // Unauthenticated liveness probe for the health check; says nothing about
  // the upstream, only that the relay is up and configured.
  if (req.method === "GET" && url.pathname === "/health") {
    return send(res, 200, JSON.stringify({ ok: true }));
  }
  if (req.method !== "POST") return send(res, 405, JSON.stringify({ error: "method not allowed" }));
  if (!ALLOWED_PATH.test(url.pathname)) return send(res, 404, JSON.stringify({ error: "not found" }));
  if (!authorized(req.headers["x-relay-key"])) return send(res, 401, JSON.stringify({ error: "unauthorized" }));
  if (overBudget(Date.now())) return send(res, 429, JSON.stringify({ error: "rate limited" }));

  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 413, JSON.stringify({ error: "body too large" }));
  }

  try {
    const upstream = await forward(url.pathname + url.search, body, req.headers["content-type"], req.headers.authkey);
    send(res, upstream.status, upstream.body, upstream.type);
  } catch (err) {
    // Name the failure in the log once; the poller records the status itself.
    console.error("relay: upstream call failed", err?.name ?? "error", err?.message ?? "");
    send(res, 502, JSON.stringify({ error: "upstream unavailable" }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`bts relay listening on 127.0.0.1:${PORT}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
