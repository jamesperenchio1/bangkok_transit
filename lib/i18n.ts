"use client";

import { create } from "zustand";
import type { Station } from "@/data/stations";
import { strings } from "./i18n-strings";
import type { Lang, Strings } from "./i18n-strings";

export { strings };
export type { Lang, Strings };


const STORAGE_KEY = "lang";

/**
 * UI language. A zustand store rather than React context because the map's
 * station cards are separate React roots (rendered into MapLibre popups) and
 * still need to follow the toggle. Defaults to English; the choice is
 * remembered per device.
 */
export const useLangStore = create<{ lang: Lang; setLang: (lang: Lang) => void }>((set) => ({
  lang: "en",
  setLang: (lang) => {
    set({ lang });
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // Storage blocked (private mode etc.) - the toggle still works this visit.
    }
    document.documentElement.lang = lang;
  },
}));

/**
 * Restore the saved choice. Called once on mount, not at module load: the
 * page is prerendered in English, and reading storage before hydration would
 * mismatch it.
 */
export function restoreLang() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    return;
  }
  if (saved === "th" || saved === "en") {
    useLangStore.getState().setLang(saved);
    return;
  }
  // First visit: follow the browser's language so Thai riders land in Thai.
  if (typeof navigator !== "undefined" && (navigator.language || "").toLowerCase().startsWith("th")) {
    useLangStore.getState().setLang("th");
  }
}

export function stationName(station: Station, lang: Lang): string {
  return lang === "th" ? station.nameTh || station.nameEn : station.nameEn;
}



/** Current language plus its string table. */
export function useT(): { lang: Lang; t: Strings } {
  const lang = useLangStore((s) => s.lang);
  return { lang, t: strings[lang] };
}
