"use client";

import { ArrowRight, MapPin, Star, Trash2 } from "lucide-react";
import { shownCode } from "@/data/stations";
import { LINE_COLORS } from "@/lib/line-colors";
import type { Lang } from "@/lib/i18n";
import type { V2Strings } from "./strings";
import type { Endpoint, ResolvedFavorite, ResolvedRecent } from "./types";
import { endpointName } from "./types";

function formatWhen(at: number, lang: Lang): string {
  if (!Number.isFinite(at) || at <= 0) return "";
  try {
    return new Intl.DateTimeFormat(lang === "th" ? "th-TH" : "en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(at));
  } catch {
    return "";
  }
}

export function SavedView({
  lang,
  s,
  favorites,
  recents,
  onRemoveFavorite,
  onRemoveRecent,
  onUseFrom,
  onUseTo,
  onOpenRecent,
}: {
  lang: Lang;
  s: V2Strings;
  favorites: ResolvedFavorite[];
  recents: ResolvedRecent[];
  onRemoveFavorite: (id: string) => void;
  onRemoveRecent: (id: string) => void;
  onUseFrom: (endpoint: Endpoint) => void;
  onUseTo: (endpoint: Endpoint) => void;
  onOpenRecent: (from: Endpoint, to: Endpoint) => void;
}) {
  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.tabSaved}</p>
        <h1 className="v2-h1">{s.savedTitle}</h1>
        <p className="v2-small v2-muted">{s.savedSubtitle}</p>
      </header>

      <section className="v2-section" aria-labelledby="v2-saved-favorites">
        <h2 id="v2-saved-favorites" className="v2-h2">
          {s.favoritesHeading}
        </h2>
        {favorites.length > 0 ? (
          <ul className="v2-saved-list">
            {favorites.map((favorite) => {
              const endpoint = favorite.endpoint;
              const name = endpointName(endpoint, lang);
              return (
                <li key={favorite.id} className="v2-card v2-saved-row">
                  <div className="v2-saved-main">
                    {endpoint.kind === "place" ? (
                      <MapPin size={16} aria-hidden="true" className="v2-place-icon" />
                    ) : (
                      <span
                        className="v2-line-dot"
                        aria-hidden="true"
                        style={{
                          background: LINE_COLORS[endpoint.station.lines[0]?.line] ?? "var(--v2-muted)",
                        }}
                      />
                    )}
                    <div className="v2-saved-copy">
                      <p className="v2-h3">{name}</p>
                      <p className="v2-caption">
                        {endpoint.kind === "station"
                          ? `${shownCode(endpoint.station)} · ${s.stationType}`
                          : [s.placeType, endpoint.place.detail].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                  <div className="v2-saved-actions">
                    <button
                      type="button"
                      className="v2-mini-btn"
                      aria-label={`${s.fromShort}: ${name}`}
                      onClick={() => onUseFrom(endpoint)}
                    >
                      {s.fromShort}
                    </button>
                    <button
                      type="button"
                      className="v2-mini-btn"
                      aria-label={`${s.toShort}: ${name}`}
                      onClick={() => onUseTo(endpoint)}
                    >
                      {s.toShort}
                    </button>
                    <button
                      type="button"
                      className="v2-icon-btn v2-icon-btn--sm"
                      aria-label={`${s.removeLabel}: ${name}`}
                      title={s.removeLabel}
                      onClick={() => onRemoveFavorite(favorite.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="v2-card v2-empty-card">
            <Star size={18} aria-hidden="true" />
            {s.favoritesEmpty}
          </p>
        )}
      </section>

      <section className="v2-section" aria-labelledby="v2-saved-recents">
        <h2 id="v2-saved-recents" className="v2-h2">
          {s.recentsHeading}
        </h2>
        {recents.length > 0 ? (
          <ul className="v2-saved-list">
            {recents.map((recent) => {
              const fromName = endpointName(recent.from, lang);
              const toName = endpointName(recent.to, lang);
              const when = formatWhen(recent.at, lang);
              return (
                <li key={recent.id} className="v2-card v2-saved-row">
                  <div className="v2-saved-main v2-saved-main--route">
                    <div className="v2-saved-copy">
                      <p className="v2-h3 v2-saved-route">
                        {fromName} <ArrowRight size={14} aria-hidden="true" /> {toName}
                      </p>
                      <p className="v2-caption">
                        {when ? `${when} · ` : ""}
                        {s.scheduledLong}
                      </p>
                    </div>
                  </div>
                  <div className="v2-saved-actions">
                    <button
                      type="button"
                      className="v2-mini-btn v2-mini-btn--primary"
                      onClick={() => onOpenRecent(recent.from, recent.to)}
                    >
                      {s.openAction}
                    </button>
                    <button
                      type="button"
                      className="v2-icon-btn v2-icon-btn--sm"
                      aria-label={`${s.removeLabel}: ${fromName} → ${toName}`}
                      title={s.removeLabel}
                      onClick={() => onRemoveRecent(recent.id)}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="v2-card v2-empty-card">{s.recentsEmpty}</p>
        )}
      </section>

    </div>
  );
}
