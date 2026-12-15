import { V2App } from "@/components/v2/V2App";

// The V2 consumer shell. Everything it needs (stations, graph, bundled places,
// fare tables) is local data, so the route works with no API routes and no
// per-user server work. See app/v2/v2.css for the Transit Ink design system.
export default function V2Page() {
  return <V2App />;
}
