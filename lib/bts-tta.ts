/**
 * Client for the live arrivals API behind www.bts.co.th (the official BTS
 * website), which replaced bts-api.topmile.com when that host started
 * answering 403 on every data path on 2026-11-30.
 *
 * The site's own front-end calls
 *   POST {API_DOMAIN}/api/TTA/TrainTimeArrival
 * with the request body encrypted client-side (see
 * https://www.bts.co.th/utils/apis/crypto/dXNhLXVpdGw.js): a random AES-256
 * key and IV encrypt the JSON body with AES-GCM, and the key+IV are sent RSA
 * (PKCS#1 v1.5) encrypted in the `Authkey` header. The response is plain
 * JSON. Reproducing that here is what lets the poller keep publishing a
 * single shared document without a browser.
 *
 * Cloudflare Workers' WebCrypto has no RSAES-PKCS1-v1_5, so the Authkey is
 * built by hand from the published public key: PKCS#1 v1.5 padding plus
 * BigInt modular exponentiation. AES-GCM does use crypto.subtle.
 *
 * Coverage is BTS Sukhumvit + Silom, same as the old host: the API answers
 * per station code (N1, CEN, E23...), which are also our internal ids for
 * those lines.
 */
import { deadlineAfter, isValidArrivals, type ArrivalPlatform, type Arrivals } from "./bts";
import { UPSTREAM_ORIGIN, upstreamAuthHeaders, upstreamUrl, type UpstreamEndpoint } from "./upstream-relay";

export const UPSTREAM = UPSTREAM_ORIGIN;
export const TTA_PATH = "/api/TTA/TrainTimeArrival";
export const UPSTREAM_TIMEOUT_MS = 8_000;

/**
 * The site's RSA public key, from
 * https://www.bts.co.th/utils/apis/crypto/ZW5jcnlwdA.js (SERVER_PUBLIC_PEM).
 * Modulus only: the exponent is 65537 (AQAB). 2048-bit, so 256-byte blocks.
 * If they rotate it, requests start failing with `ErrCode != 0` and this
 * constant is the one line to update.
 */
const RSA_MODULUS_B64URL =
  "8zsT7DJXT2PGXFYp56WywZiROQMLii-oyko8rGrW3-TlSq7VuuJfsBffMoypk_MTkBC3zCww3_1Sgt2LTF1qxNExEXeKekS_JzyfKQ2f8YNAfdw60PMX6STQt7RQQwvM_MHMOIFp5hQnl8TQoc2wz3G4o5jrXMFDMALbN3l2iAQCWUEFY9YJJFYIHrnQds62P6iIoCujMgC0hTbafnjw32tTIh8j1-rJ8pTz3PzAqnVhThTISHIGAXsmn8FyAcO6ebBiKkQKQ-BNRVJbZTS_Xud2jDkJg-22IHgOZyuQ85VNSnvBWm6PM0LXL1GiMHdBbqqUryyUImkSmB7q6YKCgQ";
// BigInt() rather than a literal: the app targets ES2017 for older phones,
// and only the Worker (which supports BigInt) imports this module.
const RSA_EXPONENT = BigInt(65537);
const RSA_BLOCK_BYTES = 256;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return BigInt("0x" + hex);
}

function bigIntToBytes(value: bigint, length: number): Uint8Array {
  const hex = value.toString(16).padStart(length * 2, "0");
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function modularPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = BigInt(1);
  let b = base % modulus;
  let e = exponent;
  while (e > BigInt(0)) {
    if (e & BigInt(1)) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= BigInt(1);
  }
  return result;
}

const RSA_MODULUS = bytesToBigInt(base64ToBytes(RSA_MODULUS_B64URL.replace(/-/g, "+").replace(/_/g, "/")));

/**
 * RSASSA/RSAES PKCS#1 v1.5 block: 0x00 0x02 || non-zero padding ||
 * 0x00 || message. Exported for the unit tests; nothing else needs it.
 */
export function pkcs1v15Encrypt(message: Uint8Array): Uint8Array {
  if (message.length > RSA_BLOCK_BYTES - 11) {
    throw new Error(`message too long for ${RSA_BLOCK_BYTES}-byte RSA block`);
  }
  const paddingLength = RSA_BLOCK_BYTES - message.length - 3;
  const block = new Uint8Array(RSA_BLOCK_BYTES);
  block[1] = 0x02;
  // Padding bytes must be non-zero; rejection sampling keeps them uniform.
  const padding = new Uint8Array(paddingLength);
  let filled = 0;
  while (filled < paddingLength) {
    const random = crypto.getRandomValues(new Uint8Array(paddingLength - filled));
    for (const byte of random) {
      if (byte === 0) continue;
      padding[filled++] = byte;
      if (filled === paddingLength) break;
    }
  }
  block.set(padding, 2);
  block.set(message, 3 + paddingLength);
  return block;
}

/**
 * What the site's `encryptApiBody` returns: the AES-GCM body (base64 of
 * IV || ciphertext+tag) and the Authkey header (base64 RSA block).
 */
export async function encryptRequest(payload: unknown): Promise<{ data: string; authKey: string }> {
  const aesKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", aesKey, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, tagLength: 128 },
      key,
      new TextEncoder().encode(JSON.stringify(payload)),
    ),
  );
  const body = new Uint8Array(iv.length + ciphertext.length);
  body.set(iv, 0);
  body.set(ciphertext, iv.length);

  const secret = new TextEncoder().encode(
    JSON.stringify({ key: bytesToBase64(aesKey), iv: bytesToBase64(iv) }),
  );
  const encryptedSecret = modularPow(bytesToBigInt(pkcs1v15Encrypt(secret)), RSA_EXPONENT, RSA_MODULUS);
  return {
    data: bytesToBase64(body),
    authKey: bytesToBase64(bigIntToBytes(encryptedSecret, RSA_BLOCK_BYTES)),
  };
}

/** One platform in the TTA payload. */
interface TtaPlatform {
  platform?: unknown;
  LineColor?: unknown;
  LineId?: unknown;
  DestinationStation?: unknown;
  DestinationStation_key?: unknown;
  train_list?: unknown;
}

interface TtaTrain {
  trainNo?: unknown;
  station?: unknown;
  station_key?: unknown;
  time_come_num?: unknown;
  time_come_double?: unknown;
  status?: unknown;
}

interface TtaStation {
  StationName_TH?: unknown;
  StationName_EN?: unknown;
  StationKey?: unknown;
  LineColor?: unknown;
  time?: unknown;
  platform_list?: unknown;
}

export interface TtaResponse {
  IsSuccess?: unknown;
  ErrCode?: unknown;
  ErrMessage?: unknown;
  data?: TtaStation;
}

const text = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * `data.time` is Bangkok wall-clock ("06/12/2026 00:19"), the minute the
 * reading was taken. Kept as server_time for diagnostics; our own `timestamp`
 * is the moment we received it, which is what the countdowns run against.
 */
function serverTimeIso(value: unknown): string {
  if (typeof value !== "string") return "";
  const match = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return "";
  const [, dd, mm, yyyy, hh, min] = match.map(Number) as unknown as number[];
  // Bangkok is UTC+7 all year (no DST).
  return new Date(Date.UTC(yyyy, mm - 1, dd, hh - 7, min)).toISOString();
}

/**
 * Trains that have already gone still appear in the list with a negative
 * ETA and `time_come: "--"`, so they are dropped rather than shown as
 * "0 min". A platform left with nothing is kept: the document's
 * carry-over logic prefers the previous reading over an empty card.
 */
function trainsOf(list: unknown): ArrivalPlatform["trains"] {
  if (!Array.isArray(list)) return [];
  const trains: ArrivalPlatform["trains"] = [];
  for (const raw of list as TtaTrain[]) {
    if (!raw || typeof raw !== "object") continue;
    const precise = number(raw.time_come_double);
    const minutes = number(raw.time_come_num);
    const eta = precise ?? minutes;
    if (eta === null || eta < 0) continue;
    trains.push({
      train_no: text(raw.trainNo),
      destination: text(raw.station),
      destination_key: text(raw.station_key),
      eta_minutes: minutes ?? Math.round(eta),
      eta_precise: precise ?? undefined,
      status: text(raw.status),
    });
  }
  return trains;
}

/**
 * The TTA payload in the shape the app already publishes. Everything the UI
 * reads (platform direction, line colour, ETAs, train numbers) is present;
 * the fields the old host computed (near_end_of_service, next_service) are
 * not, so they are neutral: an empty platform list is shown as "no arrivals
 * right now", never as a guessed next train.
 */
export function mapTtaResponse(payload: TtaResponse, code: string, now = Date.now()): Arrivals {
  const station = payload.data ?? {};
  const platforms: ArrivalPlatform[] = [];
  if (Array.isArray(station.platform_list)) {
    for (const raw of station.platform_list as TtaPlatform[]) {
      if (!raw || typeof raw !== "object") continue;
      platforms.push({
        platform: text(raw.platform),
        line_color: text(raw.LineColor),
        line_id: number(raw.LineId) ?? 0,
        direction: text(raw.DestinationStation),
        direction_key: text(raw.DestinationStation_key),
        trains: trainsOf(raw.train_list),
      });
    }
  }
  return {
    station: {
      code: text(station.StationKey, code),
      name_en: text(station.StationName_EN),
      name_th: text(station.StationName_TH),
      line_color: text(station.LineColor),
    },
    platforms,
    near_end_of_service: false,
    service_active: true,
    next_service: "",
    server_time: serverTimeIso(station.time),
    timestamp: new Date(now).toISOString(),
  };
}

/** `endpoint` selects the origin or the Thai relay in front of it; `deadline` lets a caller cut the call short on top of the per-call timeout. */
export async function fetchUpstream(
  code: string,
  deadline?: AbortSignal,
  endpoint?: UpstreamEndpoint,
): Promise<Arrivals> {
  const timeout = deadlineAfter(UPSTREAM_TIMEOUT_MS);
  const signal = deadline ? AbortSignal.any([timeout.signal, deadline]) : timeout.signal;
  try {
    const { data, authKey } = await encryptRequest({ StationKey: code.toUpperCase() });
    // The code goes in the query too: the origin ignores it, but the body is
    // encrypted, so this is what makes a request identifiable in logs and in
    // the poller's tests.
    const url = upstreamUrl(`${TTA_PATH}?station=${encodeURIComponent(code)}`, endpoint);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authkey: authKey,
        ...upstreamAuthHeaders(endpoint),
      },
      body: JSON.stringify({ data, lang: "en" }),
      signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`upstream ${res.status} for ${code}`);
    const payload = (await res.json()) as TtaResponse;
    if (payload.IsSuccess !== true || payload.ErrCode !== 0) {
      throw new Error(`upstream rejected ${code}: ${text(payload.ErrMessage, "unknown error")}`);
    }
    const arrivals = mapTtaResponse(payload, code);
    if (!isValidArrivals(arrivals)) {
      throw new Error(`upstream returned malformed arrivals for ${code}`);
    }
    return arrivals;
  } finally {
    timeout.clear();
  }
}
