import type { StationLine } from "@/data/stations";
import { lineName } from "@/lib/line-colors";
import type { Lang } from "@/lib/i18n-strings";

// A line's own colour cannot carry small text: white on BTS green (#008c44) is
// 4.34:1 at 10px, and near-black is 4.2:1, so axe fails the card either way.
// The colour goes on the dot, the label sits on the neutral chip, and the card
// and the v2 sheet draw an interchange the same way.
export function LineChips({
  lines,
  lang,
  className = "",
}: {
  lines: StationLine[];
  lang: Lang;
  className?: string;
}) {
  if (lines.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-1 ${className}`}>
      {lines.map((line) => (
        <span
          key={line.line}
          className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium leading-tight text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
        >
          <span
            aria-hidden
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: line.color }}
          />
          {lineName(line.line, lang)}
        </span>
      ))}
    </div>
  );
}
