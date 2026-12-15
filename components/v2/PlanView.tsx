"use client";

import { ArrowRight, CircleAlert, Clock } from "lucide-react";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { distanceLabel } from "@/lib/nearest-station";
import { stationName, type Lang, type Strings } from "@/lib/i18n";
import type { RouteAlternative } from "@/lib/itinerary";
import { FARE_DATA } from "./fare-data";
import { fareText, uniquePathLines, type PlanOption, type TripPlanResult } from "./journey";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName, endpointSecondary } from "./types";

function labelText(label: RouteAlternative["labels"][number], s: V2Strings, t: Strings): string {
  if (label === "fastest") return s.fastest;
  if (label === "fewest-changes") return t.fewerChanges;
  return t.lessWalking;
}

export function PlanView({
  from,
  to,
  result,
  lang,
  t,
  s,
  onOpenDetail,
}: {
  from: Endpoint;
  to: Endpoint;
  result: TripPlanResult;
  lang: Lang;
  t: Strings;
  s: V2Strings;
  onOpenDetail: (alternativeId: string) => void;
}) {
  const fromName = endpointName(from, lang);
  const toName = endpointName(to, lang);

  if (result.status !== "ok") {
    const title =
      result.status === "same"
        ? s.samePlaceTitle
        : result.status === "nearby"
          ? s.nearbyPlaceTitle
          : s.noRouteTitle;
    const body =
      result.status === "same"
        ? s.samePlaceBody
        : result.status === "nearby"
          ? [
              s.nearbyPlaceBody(stationName(result.station, lang)),
              result.startMeters + result.endMeters > 0
                ? s.nearbyPlaceWalk(distanceLabel(result.startMeters + result.endMeters, lang))
                : "",
            ]
              .filter(Boolean)
              .join(" ")
          : s.noRouteBody;

    return (
      <div className="v2-view">
        <div className="v2-card v2-state-card" role="status">
          <span className="v2-state-icon" aria-hidden="true">
            <CircleAlert size={22} />
          </span>
          <h1 className="v2-h2">{title}</h1>
          <p className="v2-body">{body}</p>
          <p className="v2-small v2-muted">
            {fromName} <span aria-hidden="true">→</span> {toName}
          </p>
        </div>
      </div>
    );
  }

  const { resolution, options } = result;

  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.planTitle}</p>
        <h1 className="v2-h2 v2-plan-route">
          {fromName} <span aria-hidden="true">→</span> {toName}
        </h1>
        <p className="v2-small v2-muted">
          {t.stops(options[0]?.path.stops ?? 0)} · {s.scheduledLong}
        </p>
      </header>

      <section className="v2-card v2-plan-endpoints" aria-label={s.exploreSelection}>
        <div className="v2-plan-endpoint">
          <span className="v2-kicker">{s.fromLabel}</span>
          <p className="v2-h3">{fromName}</p>
          <p className="v2-caption">
            {from.kind === "place"
              ? `${s.stationType}: ${stationName(resolution.anchorFrom, lang)} · ${distanceLabel(resolution.accessStart?.meters ?? 0, lang)}`
              : endpointSecondary(from, lang)}
          </p>
        </div>
        <ArrowRight size={18} aria-hidden="true" className="v2-plan-arrow" />
        <div className="v2-plan-endpoint">
          <span className="v2-kicker">{s.toLabel}</span>
          <p className="v2-h3">{toName}</p>
          <p className="v2-caption">
            {to.kind === "place"
              ? `${s.stationType}: ${stationName(resolution.anchorTo, lang)} · ${distanceLabel(resolution.accessEnd?.meters ?? 0, lang)}`
              : endpointSecondary(to, lang)}
          </p>
        </div>
      </section>

      <ul className="v2-option-list">
        {options.map((option, index) => (
          <OptionCard
            key={option.id}
            option={option}
            index={index}
            lang={lang}
            t={t}
            s={s}
            onOpen={() => onOpenDetail(option.id)}
          />
        ))}
      </ul>

      <p className="v2-note">
        {s.noLiveNote} {t.faresAsOf(FARE_DATA.retrievedAt)}
      </p>
    </div>
  );
}

function OptionCard({
  option,
  index,
  lang,
  t,
  s,
  onOpen,
}: {
  option: PlanOption;
  index: number;
  lang: Lang;
  t: Strings;
  s: V2Strings;
  onOpen: () => void;
}) {
  const lines = uniquePathLines(option.path);
  const comparisons: string[] = [];
  if (index > 0) {
    if (option.extraMinutes > 0) comparisons.push(s.extraMinutes(option.extraMinutes));
    if (option.fewerChanges > 0) comparisons.push(s.fewerChangesBy(option.fewerChanges));
    if (option.lessWalkingMeters > 0) {
      comparisons.push(s.lessWalkingBy(distanceLabel(option.lessWalkingMeters, lang)));
    }
  }

  return (
    <li>
      <button type="button" className="v2-option-card" onClick={onOpen}>
        <div className="v2-option-top">
          <span className="v2-option-labels">
            {option.labels.length > 0 ? (
              option.labels.map((label) => (
                <span
                  key={label}
                  className={`v2-pill ${label === "fastest" ? "v2-pill--signal" : "v2-pill--outline"}`}
                >
                  {labelText(label, s, t)}
                </span>
              ))
            ) : (
              <span className="v2-pill v2-pill--outline">{s.alternative}</span>
            )}
          </span>
          <span className="v2-option-duration">{t.aboutMinutes(option.totalMinutes)}</span>
        </div>

        <div className="v2-option-lines">
          {lines.map((line) => (
            <span key={line} className="v2-line-chip">
              <span className="v2-line-swatch" aria-hidden="true" style={{ background: LINE_COLORS[line] }} />
              {lineName(line, lang)}
            </span>
          ))}
        </div>

        <p className="v2-option-meta">
          {t.stops(option.path.stops)} · {t.changes(option.path.changes)}
          {option.totalWalkMeters > 0
            ? ` · ${t.walk(distanceLabel(option.totalWalkMeters, lang))}`
            : ""}
        </p>
        {comparisons.length > 0 && <p className="v2-option-compare">{comparisons.join(" · ")}</p>}

        <div className="v2-option-foot">
          <span className="v2-option-fare">{fareText(t, option.fare)}</span>
          <span className="v2-confidence">
            <Clock size={12} aria-hidden="true" />
            {s.scheduled}
          </span>
        </div>
      </button>
    </li>
  );
}
