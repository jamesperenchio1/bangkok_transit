/**
 * Refreshes the OTP-derived schedule data in one place:
 *
 *   node --experimental-strip-types scripts/refresh-gtfs.ts
 *   node --experimental-strip-types scripts/refresh-gtfs.ts --gtfs-zip=FILE
 *
 * Downloads Thailand's Namtang national GTFS feed (OTP / สนข., CC-BY 4.0)
 * once, unpacks it into a temp directory, and runs both builders against the
 * same feed:
 *   scripts/build-hop-times.ts <unzipped-dir>  -> data/hop-times.json
 *   scripts/build-service-hours.ts --gtfs-zip  -> data/service-hours.json
 *
 * This is what `.github/workflows/update-gtfs.yml` runs monthly. Guards:
 * the download must look like a plausible zip (size + magic), every required
 * GTFS file must be present, and each builder must succeed. If either builder
 * fails, both committed files are restored before exiting non-zero so a bad
 * refresh leaves no half-written state behind. Tests run in the workflow
 * before anything is committed.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  feedVersionRegression,
  grossHopShift,
  uniformHopRegression,
  type HopTimesLike,
} from "./gtfs-guards.ts";

const ROOT = path.join(import.meta.dirname, "..");
const FEED_URL = "https://namtang-api.otp.go.th/download/namtang-gtfs.zip";
const OUTPUTS = [
  path.join(ROOT, "data", "hop-times.json"),
  path.join(ROOT, "data", "service-hours.json"),
];
const REQUIRED_FILES = [
  "feed_info.txt",
  "routes.txt",
  "trips.txt",
  "stops.txt",
  "stop_times.txt",
  "frequencies.txt",
  "calendar.txt",
];
const MIN_ZIP_BYTES = 1_000_000;
const MAX_ZIP_BYTES = 250_000_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const USER_AGENT = "BangkokTransit/1.0 (static transit map data refresh; gingerbros.brew@gmail.com)";

function fail(message: string): never {
  throw new Error(message);
}

function validateZip(file: string, label: string) {
  if (!existsSync(file)) fail(`${label}: file not found at ${file}`);
  const size = statSync(file).size;
  if (size < MIN_ZIP_BYTES || size > MAX_ZIP_BYTES) {
    fail(`${label}: implausible size ${size} bytes (expected ${MIN_ZIP_BYTES}..${MAX_ZIP_BYTES})`);
  }
  const header = readFileSync(file).subarray(0, 4);
  if (header[0] !== 0x50 || header[1] !== 0x4b || header[2] !== 0x03 || header[3] !== 0x04) {
    fail(`${label}: not a zip file (missing PK header)`);
  }
}

async function download(file: string) {
  let lastError = "unknown error";
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`downloading ${FEED_URL} (attempt ${attempt}/3) ...`);
      const response = await fetch(FEED_URL, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!response.ok) fail(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length < MIN_ZIP_BYTES || buffer.length > MAX_ZIP_BYTES) {
        fail(`implausible response size ${buffer.length} bytes`);
      }
      if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
        fail("response is not a zip file (missing PK header)");
      }
      writeFileSync(file, buffer);
      return;
    } catch (error) {
      lastError = (error as Error).message;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 2_000));
    }
  }
  fail(`GTFS download failed after 3 attempts: ${lastError}`);
}

function restore(backups: Map<string, Buffer | null>) {
  for (const [file, original] of backups) {
    if (original === null) rmSync(file, { force: true });
    else writeFileSync(file, original);
  }
}

function readJson<T>(file: string): T | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

async function main() {
  const arg = process.argv.find((value) => value.startsWith("--gtfs-zip="));
  const provided = arg ? path.resolve(arg.slice("--gtfs-zip=".length)) : null;
  const tmp = mkdtempSync(path.join(os.tmpdir(), "bangkok-transit-gtfs-"));
  const backups = new Map<string, Buffer | null>();
  try {
    const zip = provided ?? path.join(tmp, "namtang-gtfs.zip");
    if (provided) {
      validateZip(provided, "reused feed");
      console.log(`using feed ${provided}`);
    } else {
      await download(zip);
      validateZip(zip, "downloaded feed");
    }

    const unzipped = path.join(tmp, "unzipped");
    mkdirSync(unzipped, { recursive: true });
    execFileSync("unzip", ["-q", zip, "-d", unzipped], { stdio: "inherit" });
    for (const name of REQUIRED_FILES) {
      if (!existsSync(path.join(unzipped, name))) {
        fail(`GTFS archive is missing ${name}`);
      }
    }

    for (const file of OUTPUTS) {
      backups.set(file, existsSync(file) ? readFileSync(file) : null);
    }
    const previousHopTimes = readJson<HopTimesLike>(OUTPUTS[0]);
    const previousServiceHours = readJson<{ feedVersion?: string }>(OUTPUTS[1]);

    try {
      execFileSync(
        process.execPath,
        ["--experimental-strip-types", path.join(ROOT, "scripts", "build-hop-times.ts"), unzipped],
        { stdio: "inherit" },
      );
      execFileSync(
        process.execPath,
        [
          "--experimental-strip-types",
          path.join(ROOT, "scripts", "build-service-hours.ts"),
          `--gtfs-zip=${zip}`,
        ],
        { stdio: "inherit" },
      );
      for (const file of OUTPUTS) {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as { lines?: Record<string, unknown> };
        if (!parsed.lines || Object.keys(parsed.lines).length === 0) {
          fail(`${path.relative(ROOT, file)} has no lines after refresh`);
        }
      }
      const nextHopTimes = readJson<HopTimesLike>(OUTPUTS[0]);
      const nextServiceHours = readJson<{ feedVersion?: string }>(OUTPUTS[1]);
      const problems = [
        feedVersionRegression(previousServiceHours?.feedVersion, nextServiceHours?.feedVersion),
        previousHopTimes && nextHopTimes ? uniformHopRegression(previousHopTimes, nextHopTimes) : null,
        previousHopTimes && nextHopTimes ? grossHopShift(previousHopTimes, nextHopTimes) : null,
      ].filter((problem): problem is string => Boolean(problem));
      if (problems.length > 0) fail(`feed guard rejected refresh: ${problems.join("; ")}`);
    } catch (error) {
      restore(backups);
      throw error;
    }
    console.log("GTFS-derived schedule data refreshed.");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(`GTFS refresh failed: ${(error as Error).message}`);
  console.error("Committed schedule data was left untouched.");
  process.exit(1);
});
