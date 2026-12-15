/**
 * 周报接口载荷（FR-RPT-01 / FR-RPT-06 / PG-04）。
 *
 * 归因与调整沿用 AA-5；图表规范由 chart-spec 统一给出，不在此处重算指标。
 */

import type { NightMetrics } from '@/lib/rules/metrics'
import type { Thresholds } from '@/lib/rules/thresholds'
import { buildWeeklyReport, type WeeklyReport } from '@/lib/scenarios/aa5-weekly'
import { buildWeeklyCharts, type ChartSpec } from '@/lib/reports/chart-spec'

export interface WeeklyReportPayload extends WeeklyReport {
  charts: ChartSpec[]
  ruleVersion: string
  isPlaceholder: true
}

export function buildWeeklyReportPayload(
  nights: NightMetrics[],
  ruleVersion: string,
  thresholds?: Thresholds,
): WeeklyReportPayload {
  const report = buildWeeklyReport({ nights, ruleVersion, thresholds })
  return {
    ...report,
    charts: buildWeeklyCharts(nights, thresholds),
    ruleVersion,
    isPlaceholder: true,
  }
}
