import { describe, expect, it } from "vitest";
import { searchLocalPlaces } from "@/lib/places-index";

describe("bundled place search", () => {
  it("finds places by English name", () => {
    expect(searchLocalPlaces("Siam Paragon", 8, "en")[0]?.name).toBe("Siam Paragon");
    expect(searchLocalPlaces("central world", 8, "en").some((p) => p.name === "Central World")).toBe(true);
    expect(searchLocalPlaces("BKK airport", 8, "en").some((p) => p.name === "Suvarnabhumi Airport")).toBe(true);
  });

  it("finds places by Thai name", () => {
    expect(searchLocalPlaces("สยามพารากอน", 8, "en")[0]?.name).toBe("Siam Paragon");
    expect(searchLocalPlaces("เซ็นทรัลเวิลด์", 8, "en").some((p) => p.name === "Central World")).toBe(true);
    expect(searchLocalPlaces("ไอคอนสยาม", 8, "en").some((p) => p.name === "ICONSIAM")).toBe(true);
  });

  it("matches aliases in both Thai and English, including aliases from the source data", () => {
    expect(searchLocalPlaces("Icon Siam", 8, "en").some((p) => p.name === "ICONSIAM")).toBe(true);
    expect(searchLocalPlaces("Mahboonkrong", 8, "en").some((p) => p.name === "MBK Center")).toBe(true);
    expect(searchLocalPlaces("General Post Office", 8, "en").some((p) => p.name === "ไปรษณีย์กลาง")).toBe(true);
    // Thai query through the bidirectional alias table.
    expect(searchLocalPlaces("ดอนเมือง", 8, "en").some((p) => p.name === "Don Mueang Airport")).toBe(true);
  });

  it("uses the Thai name in Thai results and falls back to the English name when nameTh is absent", () => {
    expect(searchLocalPlaces("สยามพารากอน", 8, "th")[0]?.name).toBe("สยามพารากอน");
    expect(searchLocalPlaces("Siam Paragon", 8, "en")[0]?.name).toBe("Siam Paragon");

    const fallback = searchLocalPlaces("KidZania", 8, "th").find((p) => p.id === "local:osm-node-5325181021");
    expect(fallback?.name).toBe("KidZania");
  });
});
