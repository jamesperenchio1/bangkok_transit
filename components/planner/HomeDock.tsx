"use client";

import { Navigation, Search } from "lucide-react";
import { useT } from "@/lib/i18n";

/**
 * The bottom of the screen, under the thumb and outside the map, so it can
 * never cover a station or a map control.
 */
export function HomeDock({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-neutral-200 bg-white px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] dark:border-neutral-800 dark:bg-neutral-900">
      {children}
    </div>
  );
}

export function WhereTo({ onClick }: { onClick: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-3 rounded-2xl border-2 border-green-700 bg-white px-4 text-left shadow-sm hover:bg-green-50 dark:bg-neutral-900 dark:hover:bg-neutral-800"
    >
      <Search size={22} className="shrink-0 text-green-700 dark:text-green-400" aria-hidden="true" />
      <span className="flex min-w-0 flex-col">
        <span className="text-lg leading-tight font-semibold">{t.whereTo}</span>
        <span className="truncate text-xs text-neutral-600 dark:text-neutral-400">{t.whereToHint}</span>
      </span>
    </button>
  );
}

export function Chips({ children }: { children: React.ReactNode }) {
  return <div className="flex gap-2 overflow-x-auto overscroll-x-contain">{children}</div>;
}

export const chipClass =
  "flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800";

export function NearestChip({ label, distance, onClick }: { label: string; distance: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={chipClass}>
      <Navigation size={14} className="shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
      <span className="max-w-60 truncate">{label}</span>
      <span className="shrink-0 text-xs text-neutral-600 dark:text-neutral-400">{distance}</span>
    </button>
  );
}
