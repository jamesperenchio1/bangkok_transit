import { describe, expect, it } from "vitest";
import {
  BUNDLE_MANIFEST_FORMAT,
  BUNDLE_MANIFEST_VERSION,
  IDLE_DOWNLOAD_STATE,
  beginVerification,
  cancelDownload,
  computeBundleChecksum,
  createBundleManifest,
  failDownload,
  markDownloadReady,
  parseBundleManifest,
  progressDownload,
  resetDownload,
  stableChecksum,
  stableHash,
  stableStringify,
  startDownload,
  validateBundleManifest,
  type DownloadState,
} from "@/lib/v2/data-bundle";

describe("stable hash and checksum helpers", () => {
  it("stableStringify sorts object keys and omits undefined properties", () => {
    expect(stableStringify({ b: 2, a: 1 })).toBe(stableStringify({ a: 1, b: 2 }));
    expect(stableStringify({ b: 2, a: 1 })).toBe('{"a":1,"b":2}');
    expect(stableStringify({ a: { d: 4, c: [3, { z: 1, y: 2 }] }, b: undefined })).toBe('{"a":{"c":[3,{"y":2,"z":1}],"d":4}}');
    expect(stableStringify({ n: Number.NaN, i: Infinity })).toBe('{"i":null,"n":null}');
    expect(stableStringify([1, undefined, 3])).toBe("[1,null,3]");
  });

  it("stableHash is deterministic, fixed-length lowercase hex and sensitive to input", () => {
    const a = stableHash("bangkok-transit");
    const b = stableHash("bangkok-transit");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(stableHash("bangkok-transiT")).not.toBe(a);
    expect(stableHash("")).toMatch(/^[0-9a-f]{16}$/);
    // Unicode text is hashed consistently.
    expect(stableHash("สยาม")).toBe(stableHash("สยาม"));
    expect(stableHash("สยาม")).not.toBe(stableHash("ชิดลม"));
  });

  it("stableChecksum ignores key order but not array order or values", () => {
    expect(stableChecksum({ a: 1, b: { c: 2, d: 3 } })).toBe(stableChecksum({ b: { d: 3, c: 2 }, a: 1 }));
    expect(stableChecksum({ a: 1, b: 2 })).not.toBe(stableChecksum({ a: 2, b: 1 }));
    expect(stableChecksum([1, 2, 3])).toBe(stableChecksum([1, 2, 3]));
    expect(stableChecksum([1, 2, 3])).not.toBe(stableChecksum([3, 2, 1]));
    expect(stableChecksum(null)).toBe(stableHash("null"));
  });
});

describe("bundle manifest", () => {
  const files = [
    { path: "stations.json", bytes: 1200, hash: "0123456789abcdef" },
    { path: "tiles/12/1/2.pbf", bytes: 3400 },
  ];

  it("creates a manifest with totalBytes and checksum that validates", () => {
    const manifest = createBundleManifest({ id: "bkk-2026-12", createdAt: 1_700_000_000_000, files });
    expect(manifest.format).toBe(BUNDLE_MANIFEST_FORMAT);
    expect(manifest.version).toBe(BUNDLE_MANIFEST_VERSION);
    expect(manifest.totalBytes).toBe(4600);
    expect(manifest.checksum).toBe(computeBundleChecksum({ id: manifest.id, createdAt: manifest.createdAt, files: manifest.files }));
    expect(manifest.checksum).toMatch(/^[0-9a-f]{16}$/);
    expect(validateBundleManifest(manifest)).toEqual({ ok: true, manifest });
  });

  it("is deterministic for the same input and independent of file entry key order", () => {
    const a = createBundleManifest({ id: "bkk", createdAt: 100, files });
    const b = createBundleManifest({ id: "bkk", createdAt: 100, files });
    expect(a).toEqual(b);

    // Re-ordering fields inside a file entry does not change the checksum,
    // while re-ordering files does.
    const reorderedKeys = { files: [{ hash: files[0].hash, bytes: files[0].bytes, path: files[0].path }, { bytes: 3400, path: "tiles/12/1/2.pbf" }] };
    expect(computeBundleChecksum({ id: "bkk", createdAt: 100, files: reorderedKeys.files as typeof files })).toBe(a.checksum);
    const reorderedFiles = createBundleManifest({ id: "bkk", createdAt: 100, files: [...files].reverse() });
    expect(reorderedFiles.checksum).not.toBe(a.checksum);
    expect(createBundleManifest({ id: "other", createdAt: 100, files }).checksum).not.toBe(a.checksum);
    expect(createBundleManifest({ id: "bkk", createdAt: 101, files }).checksum).not.toBe(a.checksum);
  });

  it("rejects tampered checksums, totals, format, version, id and dates", () => {
    const manifest = createBundleManifest({ id: "bkk", createdAt: 100, files });
    const check = (patch: Record<string, unknown>) => validateBundleManifest({ ...manifest, ...patch } as never);

    expect(check({ checksum: "0000000000000000" })).toEqual({ ok: false, error: "checksum mismatch" });
    expect(check({ checksum: "nothex" })).toEqual({ ok: false, error: "invalid checksum" });
    expect(check({ totalBytes: 1 })).toEqual({ ok: false, error: "totalBytes mismatch" });
    expect(check({ format: "other" })).toEqual({ ok: false, error: "unsupported manifest format" });
    expect(check({ version: 2 })).toEqual({ ok: false, error: "unsupported manifest version" });
    expect(check({ id: "" })).toEqual({ ok: false, error: "invalid bundle id" });
    expect(check({ id: " padded " })).toEqual({ ok: false, error: "invalid bundle id" });
    expect(check({ createdAt: -1 })).toEqual({ ok: false, error: "invalid createdAt" });
    expect(check({ createdAt: 1.5 })).toEqual({ ok: false, error: "invalid createdAt" });
    expect(validateBundleManifest(null)).toEqual({ ok: false, error: "manifest must be an object" });
    expect(validateBundleManifest([])).toEqual({ ok: false, error: "manifest must be an object" });

    // Tampering with a file invalidates the checksum as well as field validation.
    expect(check({ files: [{ path: "stations.json", bytes: 1 }] })).toEqual({ ok: false, error: "totalBytes mismatch" });
    const tampered = { ...manifest, files: [{ path: "stations.json", bytes: 4600 }], totalBytes: 4600 };
    expect(validateBundleManifest(tampered)).toEqual({ ok: false, error: "checksum mismatch" });
  });

  it("validates file paths, sizes, hashes, duplicates and emptiness", () => {
    const base = { id: "bkk", createdAt: 100 };
    const withFile = (file: Record<string, unknown>) =>
      createBundleManifest({ ...base, files: [file as never] });

    expect(validateBundleManifest(createBundleManifest({ ...base, files: [] }))).toEqual({
      ok: false,
      error: "manifest has no files",
    });
    expect(validateBundleManifest({ ...withFile({ path: "a", bytes: 1 }), files: "nope" })).toEqual({
      ok: false,
      error: "manifest has no files",
    });
    expect(validateBundleManifest({ ...withFile({ path: "a", bytes: 1 }), files: [null] })).toEqual({
      ok: false,
      error: "invalid file entry",
    });

    for (const badPath of ["", "/abs", "trail/", "a\\b", "a//b", "../a", "a/../b", "./a", "a/./b", " a", "a ", "a\tb", "a".repeat(201)]) {
      expect(validateBundleManifest(withFile({ path: badPath, bytes: 1 }))).toEqual({ ok: false, error: "invalid file path" });
    }

    for (const badBytes of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "12", null]) {
      expect(validateBundleManifest(withFile({ path: "a", bytes: badBytes }))).toEqual({
        ok: false,
        error: "invalid file size",
      });
    }

    expect(validateBundleManifest(withFile({ path: "a", bytes: 1, hash: "ABC" }))).toEqual({
      ok: false,
      error: "invalid file hash",
    });

    const duplicate = createBundleManifest({
      ...base,
      files: [
        { path: "a", bytes: 1 },
        { path: "a", bytes: 2 },
      ],
    });
    expect(validateBundleManifest(duplicate)).toEqual({ ok: false, error: "duplicate file path" });
  });

  it("parses manifest JSON and rejects invalid JSON", () => {
    const manifest = createBundleManifest({ id: "bkk", createdAt: 100, files });
    expect(parseBundleManifest(JSON.stringify(manifest))).toEqual({ ok: true, manifest });
    expect(parseBundleManifest("{bad")).toEqual({ ok: false, error: "invalid json" });
  });
});

describe("download state model", () => {
  it("moves through idle -> downloading -> verifying -> ready", () => {
    let state: DownloadState = IDLE_DOWNLOAD_STATE;
    expect(state).toEqual({ status: "idle" });
    expect(progressDownload(state, { completedFiles: 1 })).toBe(state);

    state = startDownload("bkk-2026-12", 2, 4600);
    expect(state).toEqual({
      status: "downloading",
      bundleId: "bkk-2026-12",
      completedFiles: 0,
      totalFiles: 2,
      bytesDownloaded: 0,
      totalBytes: 4600,
    });

    state = progressDownload(state, { completedFiles: 1, bytesDownloaded: 1200 });
    expect(state).toMatchObject({ completedFiles: 1, bytesDownloaded: 1200 });
    const same = progressDownload(state, { completedFiles: 1, bytesDownloaded: 1200 });
    expect(same).toBe(state);

    // Cannot verify until every file is done.
    expect(beginVerification(state)).toBe(state);

    state = progressDownload(state, { completedFiles: 99, bytesDownloaded: 99_999 });
    expect(state).toMatchObject({ completedFiles: 2, bytesDownloaded: 4600 });
    state = beginVerification(state);
    expect(state).toEqual({ status: "verifying", bundleId: "bkk-2026-12", totalFiles: 2, totalBytes: 4600 });

    state = markDownloadReady(state, " 0011223344556677 ", 5000);
    expect(state).toEqual({
      status: "ready",
      bundleId: "bkk-2026-12",
      totalFiles: 2,
      totalBytes: 4600,
      checksum: "0011223344556677",
      readyAt: 5000,
    });
  });

  it("clamps progress and ignores invalid updates or transitions", () => {
    const downloading = startDownload("bkk", 2, 100);
    expect(progressDownload(downloading, { completedFiles: -5, bytesDownloaded: -10 })).toMatchObject({
      completedFiles: 0,
      bytesDownloaded: 0,
    });
    expect(progressDownload(downloading, { completedFiles: Number.NaN, bytesDownloaded: Infinity })).toBe(downloading);

    expect(startDownload("", 1, 10)).toEqual(IDLE_DOWNLOAD_STATE);
    expect(startDownload("bkk", 0, 10)).toEqual(IDLE_DOWNLOAD_STATE);
    expect(startDownload("bkk", -1, 10)).toEqual(IDLE_DOWNLOAD_STATE);
    expect(startDownload("bkk", 1, -5)).toEqual({ ...downloading, totalFiles: 1, totalBytes: 0 });

    const verifying = beginVerification(progressDownload(downloading, { completedFiles: 2 }));
    expect(progressDownload(verifying, { completedFiles: 1 })).toBe(verifying);
    expect(beginVerification(verifying)).toBe(verifying);
    expect(markDownloadReady(downloading, "abc", 1)).toBe(downloading);
    expect(markDownloadReady(verifying, "   ", 1)).toBe(verifying);
  });

  it("handles failure and cancellation only while in flight", () => {
    const downloading = progressDownload(startDownload("bkk", 2, 100), { completedFiles: 1, bytesDownloaded: 50 });
    const failed = failDownload(downloading, "  network lost ", true);
    expect(failed).toEqual({ status: "failed", bundleId: "bkk", error: "network lost", retryable: true });
    expect(failDownload(failed, "again")).toBe(failed);
    expect(cancelDownload(failed, 1000)).toBe(failed);
    expect(markDownloadReady(failed, "abc", 1000)).toBe(failed);

    const verifying: DownloadState = { status: "verifying", bundleId: "bkk", totalFiles: 2, totalBytes: 100 };
    expect(failDownload(verifying, "   ", false)).toEqual({
      status: "failed",
      bundleId: "bkk",
      error: "download failed",
      retryable: false,
    });

    const cancelled = cancelDownload(downloading, 7000);
    expect(cancelled).toEqual({ status: "cancelled", bundleId: "bkk", cancelledAt: 7000 });
    expect(cancelDownload(cancelled, 8000)).toBe(cancelled);
    expect(failDownload(cancelled, "x")).toBe(cancelled);

    expect(failDownload(IDLE_DOWNLOAD_STATE, "x")).toBe(IDLE_DOWNLOAD_STATE);
    expect(cancelDownload(IDLE_DOWNLOAD_STATE, 1)).toBe(IDLE_DOWNLOAD_STATE);
    expect(cancelDownload(verifying, 9000)).toEqual({ status: "cancelled", bundleId: "bkk", cancelledAt: 9000 });

    const ready: DownloadState = {
      status: "ready",
      bundleId: "bkk",
      totalFiles: 2,
      totalBytes: 100,
      checksum: "0011223344556677",
      readyAt: 1,
    };
    expect(failDownload(ready, "x")).toBe(ready);
    expect(cancelDownload(ready, 2)).toBe(ready);
    expect(resetDownload()).toEqual(IDLE_DOWNLOAD_STATE);
  });
});
