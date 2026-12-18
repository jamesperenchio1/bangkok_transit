import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HelpView } from "@/components/v2/HelpView";
import { stringsFor } from "@/components/v2/strings";

describe("V2 HelpView", () => {
  it("renders the bilingual FAQ with source names in English and Thai", () => {
    const english = renderToStaticMarkup(createElement(HelpView, { lang: "en", s: stringsFor("en") }));
    expect(english).toContain("Good to know");
    expect(english).toContain("Why do some stations show live times and others do not?");
    expect(english).toContain("OTP Namtang national GTFS feed");
    expect(english).toContain("Sources:");

    const thai = renderToStaticMarkup(createElement(HelpView, { lang: "th", s: stringsFor("th") }));
    expect(thai).toContain("เรื่องที่ควรรู้");
    expect(thai).toContain("ทำไมบางสถานีแสดงเวลารถจริงและบางสถานีไม่แสดง");
    expect(thai).toContain("แหล่งข้อมูล");
  });
});
