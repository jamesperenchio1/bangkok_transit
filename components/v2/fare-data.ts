import faresJson from "@/data/fares.json";
import rulesJson from "@/data/fare-rules.json";
import type { FareData, FareRule } from "@/lib/fares";

/**
 * Fares are static, bundled data. Importing them here means a planned route
 * has a fare without fetching a lazy chunk, which keeps V2 fully usable with
 * no network at all.
 */
export const FARE_DATA: FareData = {
  ...(faresJson as unknown as FareData),
  rules: (rulesJson as { rules: FareRule[] }).rules,
};
