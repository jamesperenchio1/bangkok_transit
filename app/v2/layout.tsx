import type { Metadata } from "next";
import "../v2.css";

// /v2 is kept as a working alias for the V2 app now served at /. It renders
// the same app (including ?from=&to= and hash deep links) but stays out of
// search and points its canonical at the root.
export const metadata: Metadata = {
  title: "Journey planner",
  description: "A journey-first Bangkok rail planner: routes, step-by-step guidance and saved trips, offline.",
  robots: { index: false, follow: true },
  alternates: { canonical: "/" },
};

export default function V2Layout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
