import { expect, it } from "vitest";
import { stations } from "@/data/stations";
import { rank } from "@/lib/fuzzy";
import { findPath } from "@/lib/transit-graph";

// Pure computation only. Device tests must also measure input and rendering.
function p75(samples: number[]) {
  return samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.75) - 1];
}

it("keeps rail routing and bilingual search inside their computation budgets", () => {
  const normalize = (value: string) => value.toLowerCase().replace(/[\s.-]/g, "");
  const index = stations.map(s => [s.nameEn, s.nameTh, s.code].map(normalize));
  const queries = ["phayathi", "siam", "สยาม", "N15", "asok", "สุขุมวิท"].map(normalize);
  const routes: number[] = [], search: number[] = [];
  for (let i = 0; i < 120; i++) {
    const start = performance.now();
    const matches = rank(queries[i % queries.length], index, 8);
    const middle = performance.now();
    const path = findPath(stations[i].code, stations[(i + 89) % stations.length].code);
    routes.push(performance.now() - middle);
    search.push(middle - start);
    expect(path).not.toBeNull();
    expect(matches.length).toBeGreaterThan(0);
  }
  console.info("p75 milliseconds", { search: p75(search), rail: p75(routes) });
  expect(p75(search)).toBeLessThanOrEqual(30);
  expect(p75(routes)).toBeLessThanOrEqual(50);
});
