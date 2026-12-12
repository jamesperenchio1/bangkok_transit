/**
 * The station's "what is around here" facts: landmark and exits. One
 * component so the station card, the v2 sheet and the station page show the
 * same thing in the same order with the same labels - previously the card
 * hard-coded "Exits: " in English and the page used a heading plus a bullet
 * list, so three surfaces disagreed about the same data.
 *
 * Exits come from OSM (scripts/fetch-station-details.ts) and only exist for
 * stations whose entrances OSM maps, so nothing is invented when they are
 * missing - the line is simply absent. Long generic runs ("Exit 1" ...
 * "Exit 4") collapse to "1–4" instead of wrapping into a paragraph.
 */
export interface StationFactsLabels {
  exits: string;
  landmark: string;
}

export function StationFacts({
  exits,
  landmark,
  labels,
  className = "",
}: {
  exits?: string[];
  landmark?: string;
  labels: StationFactsLabels;
  className?: string;
}) {
  const items = exitItems(exits ?? []);
  if (!landmark && items.length === 0) return null;
  return (
    <div className={`flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-400 ${className}`}>
      {landmark ? (
        <p>
          <span className="font-medium">{labels.landmark}:</span> {landmark}
        </p>
      ) : null}
      {items.length > 0 ? (
        <p className="flex flex-wrap items-baseline gap-1">
          <span className="font-medium">{labels.exits}:</span>
          {items.map((item) => (
            <span
              key={item}
              className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] leading-tight text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200"
            >
              {item}
            </span>
          ))}
        </p>
      ) : null}
    </div>
  );
}

const BARE_EXIT = /^exit\s+(\d+)$/i;

/**
 * Exit labels as shown: bare runs of three or more consecutive numbers become
 * "1–4"; anything named ("Exit 2A", "Ari Elevator", "Entrance B") stays as
 * it is. Order is preserved, so a non-generic label splits the run.
 */
export function exitItems(exits: string[]): string[] {
  const items: string[] = [];
  let runStart: number | null = null;
  let runEnd = 0;

  const flush = () => {
    if (runStart === null) return;
    const length = runEnd - runStart + 1;
    if (length >= 3) {
      items.push(`${runStart}–${runEnd}`);
    } else {
      for (let number = runStart; number <= runEnd; number++) items.push(`Exit ${number}`);
    }
    runStart = null;
  };

  for (const exit of exits) {
    const bare = BARE_EXIT.exec(exit.trim());
    const number = bare ? Number(bare[1]) : null;
    if (number !== null && (runStart === null || number === runEnd + 1)) {
      if (runStart === null) runStart = number;
      runEnd = number;
      continue;
    }
    flush();
    if (number !== null) {
      runStart = number;
      runEnd = number;
    } else {
      items.push(exit.trim());
    }
  }
  flush();
  return items;
}
