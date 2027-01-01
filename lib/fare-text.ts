import type { FareResult } from "./fares";
import type { useT } from "./i18n";

export function fareText(t: ReturnType<typeof useT>["t"], fare: FareResult | null): string {
  if (!fare) return "";
  if (fare.complete) return t.fareTotal(fare.total);
  return fare.total > 0 ? t.farePartial(fare.total) : t.fareUnavailable;
}
