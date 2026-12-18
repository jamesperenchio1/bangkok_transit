import { V2App } from "@/components/v2/V2App";

// Working alias for the V2 app at /. It renders the same client shell so
// shared query/hash links keep working; app/v2/layout.tsx keeps it noindex.
export default function V2AliasPage() {
  return <V2App />;
}
