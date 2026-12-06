#!/usr/bin/env node
// What the data still lacks, per line, so the gaps can be filled from the
// operator's own pages instead of guessed. Read-only.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const esm = (path) => JSON.parse(readFileSync(join(root, path), "utf8"));
const raw = esm("data/stations.json");
const stations = Array.isArray(raw) ? raw : raw.stations;
const curated = esm("data/station-exits.json");

const LINES = [
  ["sukhumvit", "BTS Sukhumvit"],
  ["silom", "BTS Silom"],
  ["gold", "BTS Gold"],
  ["blue", "MRT Blue"],
  ["purple", "MRT Purple"],
  ["yellow", "MRT Yellow"],
  ["pink", "MRT Pink"],
  ["arl", "Airport Rail Link"],
  ["srtDarkRed", "SRT Dark Red"],
  ["srtLightRed", "SRT Light Red"],
];

const hasExits = (s) => (s.exits?.length ?? 0) > 0 || (curated[s.code]?.exits?.length ?? 0) > 0;
const hasLandmark = (s) => Boolean(s.landmark || curated[s.code]?.landmark);

let missingExits = 0;
let missingBoth = 0;
for (const [key, name] of LINES) {
  const onLine = stations.filter((s) => s.lines.some((l) => l.line === key));
  const noExits = onLine.filter((s) => !hasExits(s));
  const noFacts = onLine.filter((s) => !hasExits(s) && !hasLandmark(s));
  const live = onLine.filter((s) => s.hasLiveArrivals).length;
  missingExits += noExits.length;
  missingBoth += noFacts.length;
  console.log(
    `${name.padEnd(18)} ${String(onLine.length).padStart(3)} stations · ${String(live).padStart(3)} live · ` +
      `${String(noExits.length).padStart(3)} without exits · ${String(noFacts.length).padStart(3)} without any facts`,
  );
  if (noExits.length && noExits.length <= 6) {
    console.log(`  ${noExits.map((s) => `${s.nameEn} (${s.code})`).join(", ")}`);
  }
}

console.log(
  `\n${stations.length} stations · ${stations.filter(hasExits).length} with exits · ` +
    `${stations.filter(hasLandmark).length} with a landmark · ${missingExits} missing exits (${missingBoth} missing both)`,
);
console.log("Add verified facts to data/station-exits.json, keyed by station code: { \"N19\": { \"exits\": [\"Exit 1\"], \"landmark\": \"…\" } }");
