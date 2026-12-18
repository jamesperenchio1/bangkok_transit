import type { Metadata } from "next";
import { preconnect, preload } from "react-dom";
import { ARRIVALS_URL } from "@/lib/arrivals-url";
import { SITE_URL } from "@/lib/seo";

// Must match the classic map's STYLE_URL exactly, or this preload is wasted.
const MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

export const metadata: Metadata = {
  title: "Classic map",
  description: "The classic Bangkok Transit map and route sheet, kept as a compatibility fallback.",
  alternates: { canonical: `${SITE_URL}/classic` },
  // A compatibility fallback should not compete with the V2 root in search.
  robots: { index: false, follow: true },
};

export default function ClassicLayout({ children }: { children: React.ReactNode }) {
  // The classic app starts with the map and live times, so hint its first
  // downloads on this route only; the V2 root does not load the map on Home.
  preconnect("https://tiles.openfreemap.org", { crossOrigin: "anonymous" });
  preload(MAP_STYLE_URL, { as: "fetch", crossOrigin: "anonymous" });
  preconnect(new URL(ARRIVALS_URL).origin, { crossOrigin: "anonymous" });
  return <>{children}</>;
}
