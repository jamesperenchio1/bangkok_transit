import { describe, expect, it } from "vitest";
import { searchLocalPlaces } from "@/lib/places-index";

const top = (q: string, lang: "en" | "th" = "en") => searchLocalPlaces(q, 5, lang).map((p) => p.name);

describe("place search answers what was typed", () => {
  it.each([
    ["Siriraj Hospital", "Siriraj Hospital"],
    ["central world", "Central World"],
    ["icon siam", "ICONSIAM"],
    ["khao san", "Khao San Road"],
    ["chula", "Chulalongkorn University"],
    ["terminal 21", "Terminal 21"],
    ["grand palace", "Grand Palace"],
    ["bumrungrad", "Bumrungrad International Hospital"],
  ])("%s", (query, expected) => {
    expect(top(query)[0]?.toLowerCase()).toBe(expected.toLowerCase());
  });

  it("does not offer a different place that shares one word", () => {
    expect(top("Ramkhamhaeng University")).not.toContain("Ramkhamhaeng Hospital");
    expect(top("Thong Lo soi 13")).not.toContain("Soi Cowboy");
    expect(top("big c bang na")).not.toContain("Bang Phai Hospital");
  });

  it("answers in Thai for a Thai rider", () => {
    expect(top("ศิริราช", "th")[0]).toContain("ศิริราช");
  });
});
