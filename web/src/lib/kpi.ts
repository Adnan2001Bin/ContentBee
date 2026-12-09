/* KPI value and change text, in the workspace locale. */
import type { Kpi } from "@/mocks/types";
import { formatCompact, formatNumber, formatPercent } from "./format";

export function kpiValue(k: Kpi, locale: string): string {
  if (k.unit === "percent") return formatPercent(k.value, locale);
  if (k.unit === "signed") return `${k.value > 0 ? "+" : ""}${formatNumber(k.value, locale)}`;
  return formatCompact(k.value, locale);
}

export function kpiDelta(k: Kpi, locale: string): string {
  const sign = k.delta.value > 0 ? "+" : "";
  if (k.delta.unit === "percent") return `${sign}${formatPercent(k.delta.value, locale, 0)}`;
  if (k.delta.unit === "points") return `${sign}${formatNumber(k.delta.value, locale)} pts`;
  return `${sign}${formatNumber(k.delta.value, locale)}`;
}
