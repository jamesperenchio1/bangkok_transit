"use client";

import { ArrowUpDown, X } from "lucide-react";
import { useT } from "@/lib/i18n";

/** The two ends of the trip, each one tap from being changed. */
export function TripBar({
  from,
  to,
  onFrom,
  onTo,
  onSwap,
  canSwap,
  onClear,
}: {
  from: string | null;
  to: string | null;
  onFrom: () => void;
  onTo: () => void;
  onSwap: () => void;
  canSwap: boolean;
  onClear: () => void;
}) {
  const { lang, t } = useT();
  const field = (label: string, value: string | null, placeholder: string, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg bg-neutral-100 px-3 text-left text-sm dark:bg-neutral-800"
    >
      <span className="w-9 shrink-0 text-xs text-neutral-600 dark:text-neutral-400">{label}</span>
      <span lang={lang} className={`truncate ${value ? "font-semibold" : "text-neutral-600 dark:text-neutral-400"}`}>
        {value ?? placeholder}
      </span>
    </button>
  );
  const round =
    "inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800";
  return (
    <div data-trip-bar className="flex items-center gap-1">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {field(t.from, from, t.chooseStart, onFrom)}
        {field(t.to, to, t.whereTo, onTo)}
      </div>
      <div className="flex shrink-0 flex-col gap-1">
        <button type="button" onClick={onClear} aria-label={t.clear} title={t.clear} className={round}>
          <X size={20} aria-hidden="true" />
        </button>
        <button type="button" onClick={onSwap} disabled={!canSwap} aria-label={t.swap} title={t.swap} className={round}>
          <ArrowUpDown size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
