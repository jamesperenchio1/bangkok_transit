import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The V2 research ledger (`data/v2/sources.json`) is the single provenance
 * record for every dataset the next version relies on. These checks keep it
 * well formed, honest about verification, and pointed at files that exist.
 */

const ROOT = process.cwd();
const MANIFEST_PATH = "data/v2/sources.json";

interface ManifestSource {
  id: string;
  title: string;
  provider: string;
  url?: string;
  licence: string;
  licenceNotes: string;
  coverage: { scope: string; lines: string[] };
  acquisition: string;
  freshness: string;
  verification: string;
  verificationNotes: string;
  localDatasets: string[];
}

interface Manifest {
  schemaVersion: number;
  updated: string;
  scope: string;
  sources: ManifestSource[];
  knownGaps?: { unverifiedFareSystems: string[]; notes: string };
}

const manifest = JSON.parse(readFileSync(path.join(ROOT, MANIFEST_PATH), "utf8")) as Manifest;

const LINES = [
  "sukhumvit",
  "silom",
  "gold",
  "yellow",
  "pink",
  "blue",
  "purple",
  "arl",
  "srtDarkRed",
  "srtLightRed",
  "brt",
] as const;

const VERIFICATION = ["verified", "partial", "unverified", "unavailable"] as const;

const nonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

describe("V2 data source manifest", () => {
  it("has the expected top-level schema", () => {
    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(`${manifest.updated}T00:00:00Z`))).toBe(false);
    expect(nonEmptyString(manifest.scope)).toBe(true);
    expect(Array.isArray(manifest.sources)).toBe(true);
    expect(manifest.sources.length).toBeGreaterThan(0);
  });

  it("has unique, well-formed source ids", () => {
    const ids = manifest.sources.map((source) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id, id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it("requires provenance and licence fields on every source", () => {
    for (const source of manifest.sources) {
      const name = source.id ?? "<missing id>";
      for (const field of [
        "id",
        "title",
        "provider",
        "licence",
        "licenceNotes",
        "acquisition",
        "freshness",
        "verification",
        "verificationNotes",
      ] as const) {
        expect(nonEmptyString(source[field]), `${name}: ${field}`).toBe(true);
      }
      expect(VERIFICATION, name).toContain(source.verification);
      expect(source.coverage, name).toBeTruthy();
      expect(nonEmptyString(source.coverage?.scope), `${name}: coverage.scope`).toBe(true);
      expect(Array.isArray(source.coverage?.lines), `${name}: coverage.lines`).toBe(true);
      expect(source.coverage.lines.length, name).toBeGreaterThan(0);
      for (const line of source.coverage.lines) expect(LINES, `${name}: line ${line}`).toContain(line);
      expect(Array.isArray(source.localDatasets), `${name}: localDatasets`).toBe(true);
    }
  });

  it("only records URLs for sources that have one, and requires them for verified sources", () => {
    for (const source of manifest.sources) {
      if (source.url !== undefined) {
        expect(nonEmptyString(source.url), source.id).toBe(true);
        const url = new URL(source.url);
        expect(url.protocol, source.id).toBe("https:");
        expect(source.url, source.id).not.toMatch(/example\.(com|org)|placeholder|TODO/i);
      }
      if (source.verification === "verified") {
        expect(nonEmptyString(source.url), `${source.id}: verified source needs a URL`).toBe(true);
      }
    }
  });

  it("covers all 10 rail lines plus BRT across its sources", () => {
    const covered = new Set(manifest.sources.flatMap((source) => source.coverage.lines));
    for (const line of LINES) expect(covered.has(line), line).toBe(true);
  });

  it("references existing local datasets", () => {
    for (const source of manifest.sources) {
      for (const dataset of source.localDatasets) {
        expect(nonEmptyString(dataset), source.id).toBe(true);
        expect(path.isAbsolute(dataset), `${source.id}: ${dataset} must be repo-relative`).toBe(false);
        expect(dataset.split(/[\\/]/), `${source.id}: ${dataset}`).not.toContain("..");
        const resolved = path.join(ROOT, dataset);
        expect(existsSync(resolved), `${source.id}: missing ${dataset}`).toBe(true);
        expect(statSync(resolved).isFile(), `${source.id}: ${dataset} is not a file`).toBe(true);
      }
    }
  });

  it("every verified source points at at least one local dataset", () => {
    for (const source of manifest.sources) {
      if (source.verification === "verified") {
        expect(source.localDatasets.length, `${source.id}: verified but references no local dataset`).toBeGreaterThan(0);
      }
    }
  });

  it("lists unverified fare systems that exist in the fare data", () => {
    const gaps = manifest.knownGaps;
    if (!gaps) return;
    expect(nonEmptyString(gaps.notes)).toBe(true);
    expect(Array.isArray(gaps.unverifiedFareSystems)).toBe(true);
    const fares = JSON.parse(readFileSync(path.join(ROOT, "data/fares.json"), "utf8")) as {
      systems: Record<string, unknown>;
    };
    expect(gaps.unverifiedFareSystems.length).toBeGreaterThan(0);
    for (const system of gaps.unverifiedFareSystems) {
      expect(typeof system, system).toBe("string");
      expect(fares.systems[system], `unknown fare system ${system}`).toBeDefined();
    }
  });
});
