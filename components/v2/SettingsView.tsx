"use client";

import Link from "next/link";
import { useSettingsStore } from "@/lib/settings-store";
import { useLangStore, useT } from "@/lib/i18n";
import type { V2Strings } from "./strings";
import type { Lang } from "@/lib/i18n";

export function SettingsView({
  lang,
  s,
  onClearData,
  onOpenHelp,
}: {
  lang: Lang;
  s: V2Strings;
  onClearData: () => void;
  onOpenHelp: () => void;
}) {
  const { t } = useT();
  const settings = useSettingsStore((state) => state.settings);
  const update = useSettingsStore((state) => state.update);
  const setLang = useLangStore((state) => state.setLang);

  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{t.settings}</p>
        <h1 className="v2-h1">{t.settingsTitle}</h1>
      </header>

      <section className="v2-card v2-settings-card">
        <fieldset className="v2-fieldset">
          <legend className="v2-h3">{s.settingsAppearance}</legend>
          <div className="v2-choice-grid">
            {(
              [
                ["system", s.themeSystem],
                ["light", s.themeLight],
                ["dark", s.themeDark],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="v2-choice">
                <input
                  type="radio"
                  name="v2-theme"
                  value={value}
                  checked={settings.theme === value}
                  onChange={() => update({ theme: value })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="v2-fieldset">
          <legend className="v2-h3">{s.languageLabel}</legend>
          <div className="v2-choice-grid v2-choice-grid--two">
            <button
              type="button"
              className={`v2-choice-btn ${lang === "en" ? "is-active" : ""}`}
              aria-pressed={lang === "en"}
              onClick={() => setLang("en")}
            >
              English
            </button>
            <button
              type="button"
              className={`v2-choice-btn ${lang === "th" ? "is-active" : ""}`}
              aria-pressed={lang === "th"}
              onClick={() => setLang("th")}
            >
              ไทย
            </button>
          </div>
        </fieldset>

        <fieldset className="v2-fieldset">
          <legend className="v2-h3">{s.unitsLabel}</legend>
          <div className="v2-choice-grid v2-choice-grid--two">
            {(
              [
                ["metric", s.unitsMetric],
                ["imperial", s.unitsImperial],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="v2-choice">
                <input
                  type="radio"
                  name="v2-units"
                  value={value}
                  checked={settings.units === value}
                  onChange={() => update({ units: value })}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="v2-card v2-settings-card">
        <h2 className="v2-h3">{s.settingsDataTitle}</h2>
        <p className="v2-body v2-muted">{s.settingsDataBody}</p>
        <button type="button" className="v2-btn v2-btn--danger v2-btn--block" onClick={onClearData}>
          {s.clearDataAction}
        </button>
      </section>

      <button type="button" className="v2-btn v2-btn--block" onClick={onOpenHelp}>
        {s.helpKicker}
      </button>

      <Link href="/classic" className="v2-btn v2-btn--block">
        {s.classicLink}
      </Link>
    </div>
  );
}
