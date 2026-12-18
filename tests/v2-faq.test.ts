import { describe, expect, it } from "vitest";
import faq from "@/data/v2/faq.json";
import manifest from "@/data/v2/sources.json";

const sourceIds = new Set(manifest.sources.map((source) => source.id));
const CATEGORIES = new Set(["planning", "live", "fares", "stations", "offline", "data"]);

describe("V2 passenger FAQ", () => {
  it("is a non-trivial, versioned bilingual dataset", () => {
    expect(faq.schemaVersion).toBe(1);
    expect(faq.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(faq.items.length).toBeGreaterThanOrEqual(5);
  });

  it("has unique ids, known categories and complete, non-placeholder copy in both languages", () => {
    const ids = new Set<string>();
    for (const item of faq.items) {
      expect(item.id, "unique id").toMatch(/^[a-z0-9-]+$/);
      expect(ids.has(item.id), `duplicate id ${item.id}`).toBe(false);
      ids.add(item.id);
      expect(CATEGORIES.has(item.category), `category for ${item.id}`).toBe(true);

      for (const lang of ["en", "th"] as const) {
        const question = item.question[lang].trim();
        const answer = item.answer[lang].trim();
        expect(question.length, `${item.id} ${lang} question`).toBeGreaterThan(8);
        expect(answer.length, `${item.id} ${lang} answer`).toBeGreaterThan(40);
        expect(question.length, `${item.id} ${lang} question length`).toBeLessThanOrEqual(240);
        expect(answer.length, `${item.id} ${lang} answer length`).toBeLessThanOrEqual(700);
        expect(`${question} ${answer}`).not.toMatch(/TODO|FIXME|lorem ipsum/i);
      }
      // Thai copy must contain Thai script, not just an English fallback.
      expect(item.answer.th).toMatch(/[\u0E00-\u0E7F]/);
    }
  });

  it("cites only datasets that exist in the provenance manifest", () => {
    for (const item of faq.items) {
      expect(Array.isArray(item.sources), `${item.id} sources`).toBe(true);
      for (const id of item.sources) {
        expect(sourceIds.has(id), `${item.id} cites unknown source ${id}`).toBe(true);
      }
    }
  });
});
