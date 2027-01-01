import type { Metadata } from "next";

// A compatibility URL for existing installs: noindex
// here and no sitemap entry (app/sitemap.ts lists routes explicitly).
export const metadata: Metadata = {
  title: "Bangkok Transit",
  description: "Bangkok rail map, station search and journey planner.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/" },
};

export default function PreviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
