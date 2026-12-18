/**
 * Offline data bundle primitives for V2.
 *
 * This module holds the dataset manifest shape and validator, a small
 * deterministic checksum helper, and the download-state model. It does not
 * perform network requests or touch storage: the future offline bundle
 * downloader can build on these pure pieces.
 */

import { isPlainObject } from "./storage";

export const BUNDLE_MANIFEST_FORMAT = "bts.offline-bundle";
export const BUNDLE_MANIFEST_VERSION = 1;
export const MAX_BUNDLE_FILES = 10_000;
export const MAX_BUNDLE_PATH_LENGTH = 200;
export const MAX_BUNDLE_ID_LENGTH = 120;
export const MAX_BUNDLE_HASH_LENGTH = 64;

/** Stable JSON serialisation: object keys sorted, undefined properties omitted. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(normalizeForJson(value));
}

function normalizeForJson(value: unknown): unknown {
  if (value === null) return null;
  const type = typeof value;
  if (type === "string" || type === "boolean") return value;
  if (type === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => normalizeForJson(item));
  if (type === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const item = record[key];
      if (item === undefined) continue;
      out[key] = normalizeForJson(item);
    }
    return out;
  }
  // undefined, functions, symbols: JSON.stringify turns these into null inside arrays/omits them in objects.
  return null;
}

/**
 * Deterministic 16-hex-character checksum (two FNV-1a-like 32-bit passes).
 * This is a stable integrity/fingerprint helper, not a cryptographic hash.
 */
export function stableHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 = (h2 << 13) | (h2 >>> 19);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

/** Checksum of any JSON-compatible value, independent of object key order. */
export function stableChecksum(value: unknown): string {
  return stableHash(stableStringify(value));
}

// ---------------------------------------------------------------------------
// Dataset manifest

export interface BundleFileEntry {
  /** Relative path inside the bundle ("tiles/9/1/2.pbf"). */
  path: string;
  bytes: number;
  /** Optional per-file content hash (hex, 8-64 lowercase characters). */
  hash?: string;
}

export interface BundleManifest {
  format: typeof BUNDLE_MANIFEST_FORMAT;
  version: typeof BUNDLE_MANIFEST_VERSION;
  id: string;
  createdAt: number;
  files: BundleFileEntry[];
  totalBytes: number;
  checksum: string;
}

export interface BundleManifestInput {
  id: string;
  createdAt: number;
  files: readonly BundleFileEntry[];
}

export type ManifestResult = { ok: true; manifest: BundleManifest } | { ok: false; error: string };

function copyFiles(files: readonly BundleFileEntry[]): BundleFileEntry[] {
  return files.map((file) =>
    file.hash === undefined ? { path: file.path, bytes: file.bytes } : { path: file.path, bytes: file.bytes, hash: file.hash },
  );
}

/** Checksum over the manifest's canonical fields (excluding `checksum` and `totalBytes`). */
export function computeBundleChecksum(
  manifest: Pick<BundleManifest, "id" | "createdAt" | "files">,
): string {
  return stableChecksum({
    format: BUNDLE_MANIFEST_FORMAT,
    version: BUNDLE_MANIFEST_VERSION,
    id: manifest.id,
    createdAt: manifest.createdAt,
    files: copyFiles(manifest.files),
  });
}

/** Build a manifest with computed totalBytes and checksum. Validation is separate. */
export function createBundleManifest(input: BundleManifestInput): BundleManifest {
  const files = copyFiles(input.files);
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const checksum = computeBundleChecksum({ id: input.id, createdAt: input.createdAt, files });
  return {
    format: BUNDLE_MANIFEST_FORMAT,
    version: BUNDLE_MANIFEST_VERSION,
    id: input.id,
    createdAt: input.createdAt,
    files,
    totalBytes,
    checksum,
  };
}

function isSafeBundlePath(path: unknown): path is string {
  if (typeof path !== "string") return false;
  if (!path || path.length > MAX_BUNDLE_PATH_LENGTH) return false;
  if (path.trim() !== path) return false;
  if (path.includes("\\") || path.startsWith("/") || path.endsWith("/")) return false;
  // Control characters are never valid in a bundle path.
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  const segments = path.split("/");
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function isHexHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8,64}$/.test(value) && value.length <= MAX_BUNDLE_HASH_LENGTH;
}

export function validateBundleManifest(value: unknown): ManifestResult {
  if (!isPlainObject(value)) return { ok: false, error: "manifest must be an object" };
  if (value.format !== BUNDLE_MANIFEST_FORMAT) return { ok: false, error: "unsupported manifest format" };
  if (value.version !== BUNDLE_MANIFEST_VERSION) return { ok: false, error: "unsupported manifest version" };

  const id = value.id;
  if (typeof id !== "string" || !id || id.length > MAX_BUNDLE_ID_LENGTH || id.trim() !== id) {
    return { ok: false, error: "invalid bundle id" };
  }

  const createdAt = value.createdAt;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt) || !Number.isInteger(createdAt) || createdAt < 0) {
    return { ok: false, error: "invalid createdAt" };
  }

  const rawFiles = value.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) return { ok: false, error: "manifest has no files" };
  if (rawFiles.length > MAX_BUNDLE_FILES) return { ok: false, error: "too many files" };

  const files: BundleFileEntry[] = [];
  const seenPaths = new Set<string>();
  let totalBytes = 0;
  for (const raw of rawFiles) {
    if (!isPlainObject(raw)) return { ok: false, error: "invalid file entry" };
    if (!isSafeBundlePath(raw.path)) return { ok: false, error: "invalid file path" };
    if (seenPaths.has(raw.path)) return { ok: false, error: "duplicate file path" };
    const bytes = raw.bytes;
    if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0) {
      return { ok: false, error: "invalid file size" };
    }
    if (raw.hash !== undefined && !isHexHash(raw.hash)) return { ok: false, error: "invalid file hash" };
    seenPaths.add(raw.path);
    totalBytes += bytes;
    if (!Number.isSafeInteger(totalBytes)) return { ok: false, error: "bundle too large" };
    files.push(raw.hash === undefined ? { path: raw.path, bytes } : { path: raw.path, bytes, hash: raw.hash });
  }

  if (typeof value.totalBytes !== "number" || !Number.isSafeInteger(value.totalBytes) || value.totalBytes !== totalBytes) {
    return { ok: false, error: "totalBytes mismatch" };
  }

  if (typeof value.checksum !== "string" || !/^[0-9a-f]{16}$/.test(value.checksum)) {
    return { ok: false, error: "invalid checksum" };
  }
  const expected = computeBundleChecksum({ id, createdAt, files });
  if (value.checksum !== expected) return { ok: false, error: "checksum mismatch" };

  return {
    ok: true,
    manifest: {
      format: BUNDLE_MANIFEST_FORMAT,
      version: BUNDLE_MANIFEST_VERSION,
      id,
      createdAt,
      files,
      totalBytes,
      checksum: value.checksum,
    },
  };
}

export function parseBundleManifest(raw: string): ManifestResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "invalid json" };
  }
  return validateBundleManifest(parsed);
}

// ---------------------------------------------------------------------------
// Download state model

export type DownloadStatus = "idle" | "downloading" | "verifying" | "ready" | "failed" | "cancelled";

export type DownloadState =
  | { status: "idle" }
  | {
      status: "downloading";
      bundleId: string;
      completedFiles: number;
      totalFiles: number;
      bytesDownloaded: number;
      totalBytes: number;
    }
  | { status: "verifying"; bundleId: string; totalFiles: number; totalBytes: number }
  | { status: "ready"; bundleId: string; totalFiles: number; totalBytes: number; checksum: string; readyAt: number }
  | { status: "failed"; bundleId: string; error: string; retryable: boolean }
  | { status: "cancelled"; bundleId: string; cancelledAt: number };

export const IDLE_DOWNLOAD_STATE: DownloadState = { status: "idle" };

function count(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

function cleanBundleId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  if (!id || id.length > MAX_BUNDLE_ID_LENGTH) return null;
  return id;
}

function cleanTime(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

export function startDownload(bundleId: string, totalFiles: number, totalBytes: number): DownloadState {
  const id = cleanBundleId(bundleId);
  const files = count(totalFiles);
  const bytes = count(totalBytes);
  if (!id || files === null || bytes === null || files < 1) return IDLE_DOWNLOAD_STATE;
  return {
    status: "downloading",
    bundleId: id,
    completedFiles: 0,
    totalFiles: files,
    bytesDownloaded: 0,
    totalBytes: bytes,
  };
}

export interface DownloadProgressUpdate {
  completedFiles?: number;
  bytesDownloaded?: number;
}

export function progressDownload(state: DownloadState, update: DownloadProgressUpdate): DownloadState {
  if (state.status !== "downloading") return state;
  const completed = Math.min(state.totalFiles, count(update.completedFiles) ?? state.completedFiles);
  const bytes = Math.min(state.totalBytes, count(update.bytesDownloaded) ?? state.bytesDownloaded);
  if (completed === state.completedFiles && bytes === state.bytesDownloaded) return state;
  return { ...state, completedFiles: completed, bytesDownloaded: bytes };
}

/** Finish downloading and start verification. No-op unless every file is reported done. */
export function beginVerification(state: DownloadState): DownloadState {
  if (state.status !== "downloading" || state.completedFiles < state.totalFiles) return state;
  return { status: "verifying", bundleId: state.bundleId, totalFiles: state.totalFiles, totalBytes: state.totalBytes };
}

/** Mark a verifying download ready. No-op outside "verifying" or with an empty checksum. */
export function markDownloadReady(state: DownloadState, checksum: string, now: number = Date.now()): DownloadState {
  if (state.status !== "verifying") return state;
  if (typeof checksum !== "string" || !checksum.trim()) return state;
  return {
    status: "ready",
    bundleId: state.bundleId,
    totalFiles: state.totalFiles,
    totalBytes: state.totalBytes,
    checksum: checksum.trim(),
    readyAt: cleanTime(now, Date.now()),
  };
}

/** Fail an in-flight download or verification. No-op from idle/terminal states. */
export function failDownload(state: DownloadState, error: string, retryable = true): DownloadState {
  if (state.status !== "downloading" && state.status !== "verifying") return state;
  const message = typeof error === "string" && error.trim() ? error.trim() : "download failed";
  return { status: "failed", bundleId: state.bundleId, error: message, retryable: Boolean(retryable) };
}

/** Cancel an in-flight download or verification. No-op from idle/terminal states. */
export function cancelDownload(state: DownloadState, now: number = Date.now()): DownloadState {
  if (state.status !== "downloading" && state.status !== "verifying") return state;
  return { status: "cancelled", bundleId: state.bundleId, cancelledAt: cleanTime(now, Date.now()) };
}

/** Any state back to idle (e.g. "start over"). */
export function resetDownload(): DownloadState {
  return { status: "idle" };
}
