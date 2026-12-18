"use client";

import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Footprints,
  MapPin,
  TrainFront,
} from "lucide-react";
import { lineName } from "@/lib/line-colors";
import {
  confirmJourneyStep,
  estimateJourneyProgress,
} from "@/lib/journey-progress";
import type { Lang, Strings } from "@/lib/i18n";
import type { PlanOption } from "./journey";
import { describeStep, type StepDescription } from "./step-view";
import type { V2Strings } from "./strings";
import type { Endpoint } from "./types";
import { endpointName } from "./types";

export type ActiveViewModel =
  | { status: "ok"; from: Endpoint; to: Endpoint; option: PlanOption }
  | { status: "error" };

function StepGlyph({ icon }: { icon: StepDescription["icon"] }) {
  if (icon === "walk") return <Footprints size={18} aria-hidden="true" />;
  if (icon === "transfer") return <ArrowLeftRight size={18} aria-hidden="true" />;
  if (icon === "board" || icon === "ride") return <TrainFront size={18} aria-hidden="true" />;
  return <MapPin size={18} aria-hidden="true" />;
}

export function ActiveJourneyView({
  model,
  startedAt,
  now,
  manualStep,
  lang,
  t,
  s,
  onManualStep,
  onComplete,
  onCancelRequest,
}: {
  model: ActiveViewModel;
  startedAt: number;
  now: number;
  manualStep: number | null;
  lang: Lang;
  t: Strings;
  s: V2Strings;
  onManualStep: (index: number) => void;
  onComplete: () => void;
  onCancelRequest: () => void;
}) {
  if (model.status === "error") {
    return (
      <div className="v2-view">
        <div className="v2-card v2-state-card" role="status">
          <h1 className="v2-h2">{s.activeRecoverTitle}</h1>
          <p className="v2-body">{s.activeRecoverBody}</p>
          <button type="button" className="v2-btn v2-btn--danger" onClick={onCancelRequest}>
            {s.cancelJourney}
          </button>
        </div>
      </div>
    );
  }

  const { from, to, option } = model;
  const plan = option.journey;
  const basePlan = plan;
  const progress =
    manualStep !== null
      ? confirmJourneyStep(basePlan, manualStep)
      : estimateJourneyProgress(basePlan, startedAt, now);
  const stepIndex = Math.min(progress.stepIndex, basePlan.steps.length - 1);
  const current = basePlan.steps[stepIndex];
  if (!current) {
    return (
      <div className="v2-view">
        <div className="v2-card v2-state-card" role="status">
          <h1 className="v2-h2">{s.activeRecoverTitle}</h1>
          <p className="v2-body">{s.activeRecoverBody}</p>
          <button type="button" className="v2-btn v2-btn--danger" onClick={onCancelRequest}>
            {s.cancelJourney}
          </button>
        </div>
      </div>
    );
  }

  const isLast = stepIndex >= basePlan.steps.length - 1;
  const view = describeStep(current, basePlan, stepIndex, lang, t, s, from, to, option.waitMinutes);
  const nextStep = basePlan.steps[stepIndex + 1];
  const nextView = nextStep
    ? describeStep(nextStep, basePlan, stepIndex + 1, lang, t, s, from, to, option.waitMinutes)
    : null;

  const advance = () => {
    if (isLast) {
      onComplete();
      return;
    }
    const next = confirmJourneyStep(basePlan, stepIndex + 1);
    onManualStep(next.stepIndex);
  };
  const back = () => {
    const previous = confirmJourneyStep(basePlan, Math.max(0, stepIndex - 1));
    onManualStep(previous.stepIndex);
  };

  const percent = Math.round(((stepIndex + 1) / basePlan.steps.length) * 100);

  return (
    <div className="v2-view v2-active">
      <section className="v2-active-head" aria-labelledby="v2-active-title">
        <p className="v2-kicker">{s.activeTitle}</p>
        <h1 id="v2-active-title" className="v2-h2 v2-plan-route">
          {endpointName(from, lang)} <span aria-hidden="true">→</span> {endpointName(to, lang)}
        </h1>
        <div className="v2-active-meta">
          <span className="v2-pill v2-pill--signal">{s.stepOf(stepIndex + 1, basePlan.steps.length)}</span>
          <span className="v2-confidence">
            <Clock size={12} aria-hidden="true" />
            {s.scheduledLong}
          </span>
          <span className="v2-caption">{t.aboutMinutes(option.totalMinutes)}</span>
        </div>
        <div
          className="v2-progress v2-progress--lg"
          role="progressbar"
          aria-label={s.progressLabel}
          aria-valuemin={1}
          aria-valuemax={basePlan.steps.length}
          aria-valuenow={stepIndex + 1}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="v2-active-source">
          <span className={`v2-pill ${progress.source === "manual" ? "v2-pill--ink" : "v2-pill--outline"}`}>
            {progress.source === "manual" ? s.confirmedByYou : s.estimatedElapsed}
          </span>
        </div>
      </section>

      <section className="v2-card v2-current-step" aria-live="polite" aria-atomic="true">
        <div className="v2-current-head">
          <span className="v2-kicker">{s.currentStep}</span>
          <span className="v2-step-kind">{view.kindLabel}</span>
        </div>
        <div className="v2-current-main">
          <span
            className="v2-step-marker-dot v2-step-marker-dot--lg"
            aria-hidden="true"
            style={view.lineColor ? { borderColor: view.lineColor, color: view.lineColor } : undefined}
          >
            <StepGlyph icon={view.icon} />
          </span>
          <div className="v2-current-copy">
            <p className="v2-h2 v2-current-title">{view.title}</p>
            {view.detail && <p className="v2-body v2-step-detail">{view.detail}</p>}
            {view.line && (
              <span className="v2-line-chip">
                <span
                  className="v2-line-swatch"
                  aria-hidden="true"
                  style={{ background: view.lineColor ?? "var(--v2-muted)" }}
                />
                {lineName(view.line, lang)}
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="v2-card v2-next-step">
        <p className="v2-kicker">{s.nextAction}</p>
        {nextView ? (
          <>
            <p className="v2-h3">{nextView.title}</p>
            {nextView.detail && <p className="v2-small v2-muted">{nextView.detail}</p>}
          </>
        ) : (
          <p className="v2-body">{s.finalStep}</p>
        )}
      </section>

      {progress.source === "elapsed" && <p className="v2-caption v2-active-note">{s.estimatedNote}</p>}

      <div className="v2-active-controls">
        <div className="v2-actions v2-actions--split">
          <button type="button" className="v2-btn" onClick={back} disabled={stepIndex === 0}>
            <ChevronLeft size={17} aria-hidden="true" />
            {s.backStep}
          </button>
          <button type="button" className="v2-btn v2-btn--primary" onClick={advance}>
            {isLast ? (
              <>
                <Check size={17} aria-hidden="true" />
                {s.completeJourney}
              </>
            ) : (
              <>
                {s.nextStep}
                <ChevronRight size={17} aria-hidden="true" />
              </>
            )}
          </button>
        </div>
        <button type="button" className="v2-btn v2-btn--danger v2-btn--block" onClick={onCancelRequest}>
          {s.cancelJourney}
        </button>
      </div>
    </div>
  );
}
