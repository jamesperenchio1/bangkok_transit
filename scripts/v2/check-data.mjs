#!/usr/bin/env node
// V2 data foundation check: validates data/v2/sources.json and reports what the
// data still lacks (exits, schedules, facilities/accessibility, unverified
// fares). Read-only, dependency-free. Exits non-zero only on manifest/schema
// errors; research gaps are reported for follow-up.
//
//   node scripts/v2/check-data.mjs
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MANIFEST = "data/v2/sources.json";

const LINES = [
  ["sukhumvit", "BTS Sukhumvit"],
  ["silom", "BTS Silom"],
  ["gold", "BTS Gold"],
  ["yellow", "MRT Yellow"],
  ["pink", "MRT Pink"],
  ["blue", "MRT Blue"],
  ["purple", "MRT Purple"],
  ["arl", "Airport Rail Link"],
  ["srtDarkRed", "SRT Dark Red"],
  ["srtLightRed", "SRT Light Red"],
];
const ALL_LINE_KEYS = [...LINES.map(([key]) => key), "brt"];
const VERIFICATION = new Set(["verified", "partial", "unverified", "unavailable"]);

const json = (relativePath) => JSON.parse(readFileSync(join(ROOT, relativePath), "utf8"));
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;
const errors = [];

let manifest;
try {
  manifest = json(MANIFEST);
} catch (error) {
  console.error(`Cannot read ${MANIFEST}: ${error.message}`);
  process.exit(1);
}

// --- manifest validation -----------------------------------------------------
if (manifest.schemaVersion !== 1) errors.push(`${MANIFEST}: schemaVersion must be 1`);
if (!nonEmpty(manifest.updated) || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.updated)) {
  errors.push(`${MANIFEST}: updated must be YYYY-MM-DD`);
}
if (!Array.isArray(manifest.sources) || manifest.sources.length === 0) {
  errors.push(`${MANIFEST}: sources must be a non-empty array`);
}
const ids = new Set();
const coveredLines = new Set();
const counts = { verified: 0, partial: 0, unverified: 0, unavailable: 0 };

for (const source of Array.isArray(manifest.sources) ? manifest.sources : []) {
  const name = source?.id ?? "<missing id>";
  if (!nonEmpty(source?.id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(source.id)) {
    errors.push(`${name}: id must be kebab-case`);
  } else if (ids.has(source.id)) {
    errors.push(`${name}: duplicate id`);
  } else {
    ids.add(source.id);
  }
  for (const field of [
    "title",
    "provider",
    "licence",
    "licenceNotes",
    "acquisition",
    "freshness",
    "verification",
    "verificationNotes",
  ]) {
    if (!nonEmpty(source?.[field])) errors.push(`${name}: missing ${field}`);
  }
  if (!VERIFICATION.has(source?.verification)) {
    errors.push(`${name}: verification must be one of ${[...VERIFICATION].join(", ")}`);
  } else {
    counts[source.verification] += 1;
  }
  if (source?.url !== undefined) {
    try {
      const url = new URL(source.url);
      if (url.protocol !== "https:") errors.push(`${name}: url must be https`);
    } catch {
      errors.push(`${name}: invalid url`);
    }
  } else if (source?.verification === "verified") {
    errors.push(`${name}: verified source needs a url`);
  }
  if (!nonEmpty(source?.coverage?.scope)) errors.push(`${name}: missing coverage.scope`);
  if (!Array.isArray(source?.coverage?.lines) || source.coverage.lines.length === 0) {
    errors.push(`${name}: coverage.lines must be a non-empty array`);
  } else {
    for (const line of source.coverage.lines) {
      if (!ALL_LINE_KEYS.includes(line)) errors.push(`${name}: unknown line ${line}`);
      else coveredLines.add(line);
    }
  }
  if (!Array.isArray(source?.localDatasets)) {
    errors.push(`${name}: localDatasets must be an array`);
    continue;
  }
  if (source.verification === "verified" && source.localDatasets.length === 0) {
    errors.push(`${name}: verified source references no local dataset`);
  }
  for (const dataset of source.localDatasets) {
    if (!nonEmpty(dataset) || isAbsolute(dataset) || dataset.split(/[\\/]/).includes("..")) {
      errors.push(`${name}: local dataset path must be repo-relative: ${dataset}`);
      continue;
    }
    if (!existsSync(join(ROOT, dataset)) || !statSync(join(ROOT, dataset)).isFile()) {
      errors.push(`${name}: missing local dataset ${dataset}`);
    }
  }
}

for (const line of ALL_LINE_KEYS) {
  if (!coveredLines.has(line)) errors.push(`${MANIFEST}: no source covers line ${line}`);
}

const gaps = manifest.knownGaps;
if (gaps !== undefined) {
  if (!nonEmpty(gaps.notes)) errors.push(`${MANIFEST}: knownGaps.notes is required`);
  if (!Array.isArray(gaps.unverifiedFareSystems) || gaps.unverifiedFareSystems.length === 0) {
    errors.push(`${MANIFEST}: knownGaps.unverifiedFareSystems must be a non-empty array`);
  }
}

if (errors.length > 0) {
  console.error(`V2 data check FAILED (${errors.length}):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(`V2 data manifest OK: ${manifest.sources.length} sources (${manifest.updated})`);
console.log(
  `  verified ${counts.verified} · partial ${counts.partial} · ` +
    `unverified ${counts.unverified} · unavailable ${counts.unavailable}`,
);

// --- gaps: exits -------------------------------------------------------------
const stationsRaw = json("data/stations.json");
const stations = Array.isArray(stationsRaw) ? stationsRaw : stationsRaw.stations;
const curated = json("data/station-exits.json");
const hasExits = (station) => (station.exits?.length ?? 0) > 0 || (curated[station.code]?.exits?.length ?? 0) > 0;
const hasLandmark = (station) => Boolean(station.landmark || curated[station.code]?.landmark);

console.log("\nExits (OSM Overpass + data/station-exits.json overlay):");
for (const [key, name] of LINES) {
  const onLine = stations.filter((station) => station.lines.some((line) => line.line === key));
  const missing = onLine.filter((station) => !hasExits(station)).length;
  const flag = missing > 0 ? `${missing}/${onLine.length} missing` : "complete";
  console.log(`  ${name.padEnd(16)} ${String(onLine.length - missing).padStart(3)}/${String(onLine.length).padEnd(3)} with exits · ${flag}`);
}
console.log(
  `  total ${stations.filter(hasExits).length}/${stations.length} stations with exits · ` +
    `${stations.filter(hasLandmark).length} with a landmark · curated overlay keys: ${Object.keys(curated).length}`,
);
console.log("  BRT: no stations, geometry or exits in app data.");

// --- gaps: schedules ---------------------------------------------------------
const serviceHours = json("data/service-hours.json");
const hopTimes = json("data/hop-times.json");
const hasServiceHours = (key) => Boolean(serviceHours.lines?.[key]);
const hasHopTimes = (key) => Object.keys(hopTimes.lines?.[key]?.hops ?? {}).length > 0;
console.log("\nSchedules:");
for (const [key, name] of LINES) {
  const headways = hasServiceHours(key) ? "headways" : "no headways";
  const hops = hasHopTimes(key) ? "measured hops" : "formula hops (missing GTFS times)";
  console.log(`  ${name.padEnd(16)} ${headways} · ${hops}`);
}
const btsTimetable = manifest.sources.find((source) => source.id === "bts-published-timetable");
console.log(
  `  per-station first/last + frequency bands: ${btsTimetable?.verification === "verified" ? "BTS only (poller, daily)" : "missing"}`,
);
console.log("  BRT: no schedule data.");

// --- gaps: facilities / accessibility ---------------------------------------
const facilityPattern = /facilit|access|wheelchair|lift|elevator|escalator|toilet|parking|step.?free/i;
const facilityKeys = new Set();
let stationsWithFacilities = 0;
for (const station of stations) {
  const keys = Object.keys(station).filter((key) => facilityPattern.test(key));
  if (keys.length > 0) stationsWithFacilities += 1;
  for (const key of keys) facilityKeys.add(key);
}
console.log("\nFacilities / accessibility:");
console.log(
  `  ${stationsWithFacilities}/${stations.length} stations have facility or accessibility fields` +
    (facilityKeys.size ? ` (${[...facilityKeys].join(", ")})` : " (no dataset yet)"),
);
console.log("  BRT: no facility or accessibility data.");

// --- gaps: fares -------------------------------------------------------------
const fares = json("data/fares.json");
const fareSystems = Object.keys(fares.systems ?? {});
const unverifiedFares = gaps?.unverifiedFareSystems ?? [];
const verifiedFares = fareSystems.filter((system) => !unverifiedFares.includes(system));
console.log("\nFares (data/fares.json, retrieved " + (fares.retrievedAt ?? "?") + "):");
console.log(`  verified systems:   ${verifiedFares.join(", ") || "none"}`);
console.log(`  unverified systems: ${unverifiedFares.join(", ") || "none"}`);
for (const system of unverifiedFares) {
  if (!fareSystems.includes(system)) console.log(`  WARNING: manifest names unknown fare system ${system}`);
}
console.log(`  ${gaps?.notes ?? "No fare gap notes recorded in the manifest."}`);

console.log("\nData check complete (gaps are reported above; exit code 0).");
