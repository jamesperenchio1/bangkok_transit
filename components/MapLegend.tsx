import { useT } from "@/lib/i18n";
import { LINE_COLORS, LINE_ORDER, lineName } from "@/lib/line-colors";

export function MapLegend() {
  const { lang } = useT();
  return (
    <ul>
      {LINE_ORDER.map(line => (
        <li key={line} className="flex min-h-11 items-center gap-3">
          <span className="h-2 w-7 shrink-0 rounded-full" style={{ backgroundColor: LINE_COLORS[line] }} aria-hidden="true" />
          {lineName(line, lang)}
        </li>
      ))}
    </ul>
  );
}
