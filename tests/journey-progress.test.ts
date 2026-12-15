import { describe, expect, it } from "vitest";
import { buildJourneyPlan, confirmJourneyStep, estimateJourneyProgress } from "@/lib/journey-progress";
import { findPath } from "@/lib/transit-graph";

describe("journey progress", () => {
  it("turns a route into rider steps with one ride per service", () => {
    const path = findPath("N8", "BL22");
    expect(path).not.toBeNull();
    const plan = buildJourneyPlan(path!);
    const waitAt = plan.steps.findIndex((s) => s.action === "wait");
    expect(waitAt).toBeGreaterThanOrEqual(0);
    expect(plan.steps[waitAt + 1]?.action).toBe("ride");
    expect(plan.steps[waitAt + 1]?.stops).toBeGreaterThan(0);
    expect(plan.steps.at(-1)?.action).toBe("arrive");
  });

  it("advances by elapsed time without claiming confirmation", () => {
    const plan = buildJourneyPlan(findPath("N8", "BL22")!);
    const progress = estimateJourneyProgress(plan, 0, 60_000);
    expect(progress.source).toBe("elapsed");
    expect(progress.fraction).toBeGreaterThanOrEqual(0);
    expect(progress.fraction).toBeLessThanOrEqual(1);
  });

  it("does not run past the destination when the clock does", () => {
    const plan = buildJourneyPlan(findPath("N8", "BL22")!);
    const progress = estimateJourneyProgress(plan, 0, 24 * 60 * 60_000);
    expect(progress.stepIndex).toBe(plan.steps.length - 1);
  });

  it("manual confirmation is the only confirmed source", () => {
    const plan = buildJourneyPlan(findPath("N8", "BL22")!);
    expect(confirmJourneyStep(plan, 1)).toEqual({ stepIndex: 1, source: "manual", fraction: 0 });
    expect(estimateJourneyProgress(plan, 0, 1000, 99).stepIndex).toBe(plan.steps.length - 1);
  });
});
