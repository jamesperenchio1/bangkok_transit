import type { Metadata } from "next";
import "./mobile.css";

// A design preview, not a page people should land on from search: noindex
// here and no sitemap entry (app/sitemap.ts lists routes explicitly).
export const metadata: Metadata = {
  title: "Bangkok Transit",
  description: "Bangkok rail map, station search and journey planner.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/v2" },
};

export default function PreviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
