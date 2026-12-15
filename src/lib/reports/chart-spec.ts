/**
 * 报告图表规范（FR-RPT-06 第 1)~3) 条，M1 冻结）。
 *
 * 1) 每张图只表达 1 个主变量，标题即结论；
 * 2) 默认趋势线 + 达标参考线，达标/未达标用色区分，颜色不作为唯一区分手段（附图标或文字）；
 * 3) 单位与口径在图上固定标注。
 * 第 4) 条（跨报告图表形式一致）在 M2 冻结，本模块不涉及。
 */

import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'

export type ChartKey = 'usage' | 'ahi' | 'leak'
export type PointStatus = 'ok' | 'watch' | 'missing'

/** 少于该晚数只显示散点，不画趋势线（FR-RPT-06 异常分支） */
export const MIN_TREND_POINTS = 3

export const CALIBER_NOTE = '口径：治疗夜（FD-30），仅 A/B 级数据进入趋势；单位与参考线在图上固定标注。'

export interface ChartPoint {
  nightDate: string
  value: number | null
  status: PointStatus
}

export interface ChartLegendItem {
  status: PointStatus
  /** 图标或文字，保证颜色不是唯一区分手段 */
  marker: string
  label: string
}

export interface ChartSpec {
  key: ChartKey
  /** 唯一主变量 */
  metric: string
  /** 标题即结论 */
  title: string
  unit: string
  caliber: string
  /** 达标参考线 */
  reference: { label: string; value: number }
  points: ChartPoint[]
  mode: 'trend' | 'scatter'
  legend: ChartLegendItem[]
  note: string | null
  sampleNights: number
}

const LEGEND: ChartLegendItem[] = [
  { status: 'ok', marker: '✓', label: '达标' },
  { status: 'watch', marker: '!', label: '需关注' },
  { status: 'missing', marker: '—', label: '无有效数据' },
]

function usableNights(nights: NightMetrics[]): NightMetrics[] {
  return [...nights]
    .filter((n) => n.quality === 'A' || n.quality === 'B')
    .sort((a, b) => a.nightDate.localeCompare(b.nightDate))
}

function statusOf(value: number | null, ok: (v: number) => boolean): PointStatus {
  if (value === null) return 'missing'
  return ok(value) ? 'ok' : 'watch'
}

function halfAverage(points: ChartPoint[]): number | null {
  const valid = points.filter((p) => p.value !== null)
  if (valid.length < 4) return null
  const half = Math.floor(valid.length / 2)
  const avg = (xs: ChartPoint[]) =>
    xs.reduce((a, p) => a + (p.value as number), 0) / Math.max(1, xs.length)
  return Math.round(avg(valid.slice(valid.length - half)) - avg(valid.slice(0, valid.length - half)))
}

/** 使用时长图：单变量 + 4 小时参考线 */
export function buildUsageChart(nights: NightMetrics[], th: Thresholds = DEFAULT_THRESHOLDS): ChartSpec {
  const usable = usableNights(nights)
  const points: ChartPoint[] = usable.map((n) => ({
    nightDate: n.nightDate,
    value: n.usageMinutes,
    status: statusOf(n.usageMinutes, (v) => v >= th.adherenceMinMinutes),
  }))
  const valid = points.filter((p) => p.value !== null)
  const avg = valid.length === 0 ? null : Math.round(valid.reduce((a, p) => a + (p.value as number), 0) / valid.length)
  const diff = halfAverage(points)

  let title: string
  if (avg === null) {
    title = '近 7 晚没有可用的使用时长数据。'
  } else if (diff === null) {
    title = `近 ${valid.length} 晚平均使用 ${formatUsage(avg)}，样本不足，暂不判断方向。`
  } else if (diff > 0) {
    title = `近 ${valid.length} 晚平均使用 ${formatUsage(avg)}，比前半段多 ${diff} 分钟。`
  } else if (diff < 0) {
    title = `近 ${valid.length} 晚平均使用 ${formatUsage(avg)}，比前半段少 ${Math.abs(diff)} 分钟。`
  } else {
    title = `近 ${valid.length} 晚平均使用 ${formatUsage(avg)}，与前半段持平。`
  }

  return {
    key: 'usage',
    metric: '使用时长',
    title,
    unit: '分钟',
    caliber: CALIBER_NOTE,
    reference: { label: `每晚 4 小时参考线（${th.adherenceMinMinutes} 分钟）`, value: th.adherenceMinMinutes },
    points,
    mode: valid.length < MIN_TREND_POINTS ? 'scatter' : 'trend',
    legend: LEGEND,
    note: valid.length < MIN_TREND_POINTS ? `数据点少于 ${MIN_TREND_POINTS} 晚，只显示散点与说明，不画趋势线。` : null,
    sampleNights: valid.length,
  }
}

/** AHI 图：单变量 + 关注参考线 */
export function buildAhiChart(nights: NightMetrics[], th: Thresholds = DEFAULT_THRESHOLDS): ChartSpec {
  const usable = usableNights(nights)
  const points: ChartPoint[] = usable.map((n) => ({
    nightDate: n.nightDate,
    value: n.ahi,
    status: statusOf(n.ahi, (v) => v <= th.highAhiAbsolute),
  }))
  const valid = points.filter((p) => p.value !== null)
  const avg =
    valid.length === 0 ? null : Math.round((valid.reduce((a, p) => a + (p.value as number), 0) / valid.length) * 10) / 10

  const title =
    avg === null
      ? '近 7 晚没有可用的 AHI 数据。'
      : `近 ${valid.length} 晚 AHI 平均 ${avg} 次/小时，${
          avg <= th.highAhiAbsolute ? '未超过' : '高于'
        } ${th.highAhiAbsolute} 次/小时的关注参考线。`

  return {
    key: 'ahi',
    metric: 'AHI',
    title,
    unit: '次/小时',
    caliber: CALIBER_NOTE,
    reference: { label: `关注参考线（${th.highAhiAbsolute} 次/小时）`, value: th.highAhiAbsolute },
    points,
    mode: valid.length < MIN_TREND_POINTS ? 'scatter' : 'trend',
    legend: LEGEND,
    note: valid.length < MIN_TREND_POINTS ? `数据点少于 ${MIN_TREND_POINTS} 晚，只显示散点与说明，不画趋势线。` : null,
    sampleNights: valid.length,
  }
}

/** 漏气图：单变量 + 漏气 P95 关注参考线 */
export function buildLeakChart(nights: NightMetrics[], th: Thresholds = DEFAULT_THRESHOLDS): ChartSpec {
  const usable = usableNights(nights)
  const points: ChartPoint[] = usable.map((n) => ({
    nightDate: n.nightDate,
    value: n.leakP95,
    status: statusOf(n.leakP95, (v) => v <= th.leakP95Watch),
  }))
  const valid = points.filter((p) => p.value !== null)
  const max = valid.length === 0 ? null : Math.max(...valid.map((p) => p.value as number))

  const title =
    max === null
      ? '近 7 晚没有可用的漏气数据。'
      : `近 ${valid.length} 晚漏气 P95 最高 ${max} L/min，${
          max <= th.leakP95Watch ? '低于' : '高于'
        } ${th.leakP95Watch} L/min 的关注参考线。`

  return {
    key: 'leak',
    metric: '漏气 P95',
    title,
    unit: 'L/min',
    caliber: CALIBER_NOTE,
    reference: { label: `关注参考线（${th.leakP95Watch} L/min）`, value: th.leakP95Watch },
    points,
    mode: valid.length < MIN_TREND_POINTS ? 'scatter' : 'trend',
    legend: LEGEND,
    note: valid.length < MIN_TREND_POINTS ? `数据点少于 ${MIN_TREND_POINTS} 晚，只显示散点与说明，不画趋势线。` : null,
    sampleNights: valid.length,
  }
}

export function buildWeeklyCharts(nights: NightMetrics[], th: Thresholds = DEFAULT_THRESHOLDS): ChartSpec[] {
  return [buildUsageChart(nights, th), buildAhiChart(nights, th), buildLeakChart(nights, th)]
}
