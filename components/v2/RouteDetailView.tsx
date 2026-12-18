"use client";

import {
  ArrowLeftRight,
  ArrowRight,
  Clock,
  Flag,
  Footprints,
  MapPin,
  Star,
  TrainFront,
} from "lucide-react";
import { LINE_COLORS, lineName } from "@/lib/line-colors";
import { distanceLabel } from "@/lib/nearest-station";
import { clockLabel } from "@/lib/service-hours";
import { stationName, type Lang, type Strings } from "@/lib/i18n";
import { FARE_DATA } from "./fare-data";
import { fareText, type PlanOption, type TripResolution } from "./journey";
import { describeStep } from "./step-view";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName, endpointSecondary } from "./types";

function StepIcon({ icon }: { icon: ReturnType<typeof describeStep>["icon"] }) {
  if (icon === "walk") return <Footprints size={16} aria-hidden="true" />;
  if (icon === "transfer") return <ArrowLeftRight size={16} aria-hidden="true" />;
  if (icon === "board" || icon === "ride") return <TrainFront size={16} aria-hidden="true" />;
  return <MapPin size={16} aria-hidden="true" />;
}

export function RouteDetailView({
  from,
  to,
  resolution,
  option,
  lang,
  t,
  s,
  isFavorite,
  onToggleFavorite,
  activeExists,
  onStart,
}: {
  from: Endpoint;
  to: Endpoint;
  resolution: TripResolution;
  option: PlanOption;
  lang: Lang;
  t: Strings;
  s: V2Strings;
  isFavorite: (endpoint: Endpoint) => boolean;
  onToggleFavorite: (endpoint: Endpoint) => void;
  activeExists: boolean;
  onStart: () => void;
}) {
  const fromName = endpointName(from, lang);
  const toName = endpointName(to, lang);
  const journey = option.journey;
  const timing = option.timing;
  const fare = option.fare;

  const serviceNote =
    timing.service === "ended" && timing.firstTrain
      ? t.serviceEnded(clockLabel(timing.firstTrain, lang))
      : timing.service === "notStarted" && timing.firstTrain
        ? t.serviceNotStarted(clockLabel(timing.firstTrain, lang))
        : timing.lastTrainRisk && timing.lastTrain
          ? t.lastTrainRisk(clockLabel(timing.lastTrain, lang))
          : null;

  return (
    <div className="v2-view">
      <header className="v2-view-head">
        <p className="v2-kicker">{s.routeDetailTitle}</p>
        <h1 className="v2-h2 v2-plan-route">
          {fromName} <span aria-hidden="true">→</span> {toName}
        </h1>
      </header>

      <section className="v2-card v2-endpoint-summary" aria-label={s.exploreSelection}>
        <div className="v2-endpoint-summary-row">
          <div className="v2-endpoint-summary-main">
            <span className="v2-kicker">{s.fromLabel}</span>
            <p className="v2-h3">{fromName}</p>
            <p className="v2-caption">
              {from.kind === "place"
                ? `${s.stationType}: ${stationName(resolution.anchorFrom, lang)} · ${distanceLabel(resolution.accessStart?.meters ?? 0, lang)}`
                : endpointSecondary(from, lang)}
            </p>
          </div>
          <button
            type="button"
            className={`v2-icon-btn ${isFavorite(from) ? "is-active" : ""}`}
            aria-pressed={isFavorite(from)}
            aria-label={isFavorite(from) ? s.removeFavorite : s.saveFavorite}
            title={isFavorite(from) ? s.removeFavorite : s.saveFavorite}
            onClick={() => onToggleFavorite(from)}
          >
            <Star size={16} aria-hidden="true" fill={isFavorite(from) ? "currentColor" : "none"} />
          </button>
        </div>
        <span className="v2-summary-connector" aria-hidden="true">
          <ArrowRight size={16} />
        </span>
        <div className="v2-endpoint-summary-row">
          <div className="v2-endpoint-summary-main">
            <span className="v2-kicker">{s.toLabel}</span>
            <p className="v2-h3">{toName}</p>
            <p className="v2-caption">
              {to.kind === "place"
                ? `${s.stationType}: ${stationName(resolution.anchorTo, lang)} · ${distanceLabel(resolution.accessEnd?.meters ?? 0, lang)}`
                : endpointSecondary(to, lang)}
            </p>
          </div>
          <button
            type="button"
            className={`v2-icon-btn ${isFavorite(to) ? "is-active" : ""}`}
            aria-pressed={isFavorite(to)}
            aria-label={isFavorite(to) ? s.removeFavorite : s.saveFavorite}
            title={isFavorite(to) ? s.removeFavorite : s.saveFavorite}
            onClick={() => onToggleFavorite(to)}
          >
            <Star size={16} aria-hidden="true" fill={isFavorite(to) ? "currentColor" : "none"} />
          </button>
        </div>
      </section>

      <section className="v2-card v2-summary-card" aria-label={s.planTitle}>
        <div className="v2-summary-top">
          <div>
            <p className="v2-kicker">{s.estimated}</p>
            <p className="v2-duration">{t.aboutMinutes(option.totalMinutes)}</p>
            {option.waitMinutes !== null && (
              <p className="v2-caption">{s.waitingScheduled(option.waitMinutes)}</p>
            )}
          </div>
          <div className="v2-summary-chips">
            <span className="v2-confidence">
              <Clock size={12} aria-hidden="true" />
              {s.scheduledLong}
            </span>
            <span className="v2-confidence">
              {fare && fare.complete ? s.fareTable : t.fareUnavailable}
            </span>
            {option.totalWalkMeters > 0 && (
              <span className="v2-confidence">{s.estimatedWalk}</span>
            )}
          </div>
        </div>

        <dl className="v2-stat-grid">
          <div className="v2-stat">
            <dt>{s.stepKindRide}</dt>
            <dd>{t.stops(option.path.stops)}</dd>
          </div>
          <div className="v2-stat">
            <dt>{s.stepKindTransfer}</dt>
            <dd>{t.changes(option.path.changes)}</dd>
          </div>
          <div className="v2-stat">
            <dt>{s.walkStep}</dt>
            <dd>
              {option.totalWalkMeters > 0 ? distanceLabel(option.totalWalkMeters, lang) : "—"}
            </dd>
          </div>
          <div className="v2-stat">
            <dt>{s.fareTable}</dt>
            <dd>{fareText(t, fare)}</dd>
          </div>
        </dl>

        <div className="v2-line-row">
          {[...new Set(option.path.legs.filter((leg) => leg.line).map((leg) => leg.line!))].map((line) => (
            <span key={line} className="v2-line-chip">
              <span className="v2-line-swatch" aria-hidden="true" style={{ background: LINE_COLORS[line] }} />
              {lineName(line, lang)}
            </span>
          ))}
        </div>

        {serviceNote && (
          <p className="v2-inline-note v2-inline-note--warn" role="status">
            {serviceNote}
          </p>
        )}
        <p className="v2-caption v2-summary-note">
          {s.noLiveNote} {t.faresAsOf(FARE_DATA.retrievedAt)}
        </p>
      </section>

      <section aria-labelledby="v2-steps-title">
        <h2 id="v2-steps-title" className="v2-h2 v2-steps-heading">
          {s.routeDetailTitle}
        </h2>
        <ol className="v2-steps">
          {journey.steps.map((step, index) => {
            const view = describeStep(step, journey, index, lang, t, s, from, to, option.waitMinutes);
            return (
              <li key={step.id} className={`v2-step v2-step--${view.icon}`}>
                <div className="v2-step-marker" aria-hidden="true">
                  <span
                    className="v2-step-marker-dot"
                    style={view.lineColor ? { borderColor: view.lineColor, color: view.lineColor } : undefined}
                  >
                    <StepIcon icon={view.icon} />
                  </span>
                </div>
                <div className="v2-step-body">
                  <div className="v2-step-head">
                    <span className="v2-step-kind">{view.kindLabel}</span>
                    {view.line && view.lineColor && (
                      <span className="v2-step-line">
                        <span
                          className="v2-line-swatch"
                          aria-hidden="true"
                          style={{ background: view.lineColor }}
                        />
                        {lineName(view.line, lang)}
                      </span>
                    )}
                  </div>
                  <p className="v2-step-title">{view.title}</p>
                  {view.detail && <p className="v2-step-detail">{view.detail}</p>}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {fare && fare.segments.length > 0 && (
        <details className="v2-card v2-disclosure">
          <summary className="v2-disclosure-summary">
            <span>{s.fareDetails}</span>
            <span>{fareText(t, fare)}</span>
          </summary>
          <ul className="v2-fare-list">
            {fare.segments.map((segment, index) => (
              <li key={index}>
                <span>{lang === "th" ? segment.nameTh || segment.name : segment.name}</span>
                <span>{segment.fare === null ? t.fareUnavailable : t.fareTotal(segment.fare)}</span>
              </li>
            ))}
          </ul>
          {fare.applied.length > 0 && (
            <ul className="v2-fare-rules">
              {fare.applied.map((rule) => (
                <li key={rule.id}>{lang === "th" ? rule.message.th : rule.message.en}</li>
              ))}
            </ul>
          )}
          <p className="v2-caption">{t.faresAsOf(fare.asOf)}</p>
        </details>
      )}

      <div className="v2-detail-actions">
        <button type="button" className="v2-btn v2-btn--primary v2-btn--block" onClick={onStart}>
          <Flag size={18} aria-hidden="true" />
          {s.startJourney}
        </button>
        {activeExists && <p className="v2-caption v2-detail-note">{s.replaceActiveNote}</p>}
      </div>
    </div>
  );
}
