import type { Metadata } from "next";
import "./v2.css";

// Still a preview / next-generation shell rather than a public landing page:
// keep it out of search and out of the sitemap (app/sitemap.ts lists routes
// explicitly).
export const metadata: Metadata = {
  title: "Journey planner",
  description: "A journey-first Bangkok rail planner: routes, step-by-step guidance and saved trips, offline.",
  robots: { index: false, follow: false },
  alternates: { canonical: "/v2" },
};

export default function V2Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
