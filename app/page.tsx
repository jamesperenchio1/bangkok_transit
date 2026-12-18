import type { Metadata } from "next";
import { V2App } from "@/components/v2/V2App";
import { SITE_DESCRIPTION, SITE_TAGLINE, SITE_URL } from "@/lib/seo";
import "./v2.css";

// The default rider-facing app is now the V2 journey-first shell. Everything
// it needs (stations, graph, bundled places, fare tables) is local data, so
// the route works with no API routes and no per-user server work. The classic
// map remains reachable at /classic; /v2 is a noindex alias.
export const metadata: Metadata = {
  title: { absolute: SITE_TAGLINE },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: `${SITE_URL}/`,
    types: { "text/markdown": `${SITE_URL}/md/index.md` },
  },
};

export default function Home() {
  return <V2App />;
}
