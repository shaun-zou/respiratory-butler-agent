/**
 * PG-03 指标详情（FR-RPT-04/06、FR-MON-02~06/13；AC-10/AC-23）。
 *
 * 单指标趋势 + 个体基线（标注来源与窗口）+ 术语卡（SRC-2，带版本）+ 常见原因。
 * 硬约束：缺失不填 0；基线不足 14 晚显示「还需 N 晚」并回退绝对标准；
 * 常见原因只引用经审核条目，未收录时明确说「暂无可靠依据」。
 */

import type { DataQuality } from '@/lib/types'
import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import {
  DEFAULT_WINDOW_NIGHTS,
  computeBaseline,
  nightsNeeded,
  type BaselineSource,
} from '@/lib/rules/baseline'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'
import { SEED_ENTRIES, isUsable, type KbEntry } from '@/lib/kb/entries'

export type MetricKey = 'usage' | 'ahi' | 'leak'

export const METRIC_KEYS: readonly MetricKey[] = ['usage', 'ahi', 'leak']

interface MetricMeta {
  label: string
  unit: string
  /** 术语卡条目（SRC-2 指标口径） */
  termKbId: string
  /** 常见原因：只引用经审核的操作类条目，未收录则为空 */
  causeKbIds: string[]
  absolute: { p50: number; p90: number }
  ruleIds: string[]
}

const META: Record<MetricKey, MetricMeta> = {
  usage: {
    label: '使用时长',
    unit: '分钟',
    termKbId: 'KB-0203',
    causeKbIds: [],
    absolute: {
      p50: DEFAULT_THRESHOLDS.adherenceMinMinutes,
      p90: DEFAULT_THRESHOLDS.adherenceMinMinutes,
    },
    ruleIds: ['AR-04'],
  },
  ahi: {
    label: 'AHI',
    unit: '次/小时',
    termKbId: 'KB-0201',
    causeKbIds: [],
    absolute: {
      p50: DEFAULT_THRESHOLDS.highAhiAbsolute,
      p90: DEFAULT_THRESHOLDS.highAhiAbsolute,
    },
    ruleIds: ['AR-02', 'AR-04'],
  },
  leak: {
    label: '漏气',
    unit: 'L/min',
    termKbId: 'KB-0202',
    // 漏气没有经审核的病因条目，只引用设备操作类自查项
    causeKbIds: ['KB-0102'],
    absolute: { p50: DEFAULT_THRESHOLDS.leakP95Watch, p90: DEFAULT_THRESHOLDS.leakP95Watch },
    ruleIds: ['AR-02', 'AR-04'],
  },
}

export interface MetricPoint {
  nightDate: string
  /** 无有效数据为 null，绝不填 0 */
  value: number | null
  display: string
  quality: DataQuality
}

export interface BaselineView {
  /** 当前用于对比的基线值；未建立时为绝对标准 */
  p50: number
  p90: number
  source: BaselineSource
  sourceLabel: string
  windowNights: number
  /** 还需多少晚建立个人基线；已建立为 0 */
  nightsNeeded: number
  isAbsoluteFallback: boolean
}

export interface TermCardView {
  kbId: string
  title: string
  plain: string
  source: string
  version: string
}

export interface CauseView {
  kbId: string
  title: string
  plain: string
}

export interface MetricTrend {
  direction: 'up' | 'down' | 'flat' | 'insufficient'
  /** 标题即结论（FR-RPT-06 第 1 条） */
  text: string
}

export interface MetricDetailView {
  metric: MetricKey
  label: string
  unit: string
  /** 最近一夜的展示值；无有效数据为 null */
  current: string | null
  points: MetricPoint[]
  sampleNights: number
  windowNights: number
  baseline: BaselineView
  trend: MetricTrend
  termCard: TermCardView | null
  causes: CauseView[]
  causesNote: string | null
  ruleIds: string[]
  ruleVersion: string
}

const SOURCE_LABEL: Record<BaselineSource, string> = {
  self: '个人基线（近 14 晚分位数）',
  doctor: '医生设定值',
  absolute: '绝对标准（个人基线未建立）',
}

function valueOf(metric: MetricKey, night: NightMetrics): number | null {
  if (metric === 'usage') return night.usageMinutes
  if (metric === 'ahi') return night.ahi
  return night.leakP95
}

function displayOf(metric: MetricKey, value: number | null): string {
  if (value === null) return '无有效数据'
  if (metric === 'usage') return formatUsage(value)
  if (metric === 'leak') return `${value} L/min`
  return String(value)
}

function isUsableNight(n: NightMetrics): boolean {
  return n.quality === 'A' || n.quality === 'B'
}

function trendOf(metric: MetricKey, points: MetricPoint[]): MetricTrend {
  const usable = points.filter((p) => p.value !== null) as Array<MetricPoint & { value: number }>
  if (usable.length < 4) {
    return { direction: 'insufficient', text: `样本不足 4 晚，先只记录${META[metric].label}，不做趋势判断。` }
  }
  const half = Math.floor(usable.length / 2)
  const first = usable.slice(0, half)
  const second = usable.slice(-half)
  const avg = (list: Array<{ value: number }>) => list.reduce((a, b) => a + b.value, 0) / list.length
  const diff = avg(second) - avg(first)
  const tolerance = metric === 'usage' ? 10 : 0.5
  const direction: MetricTrend['direction'] = Math.abs(diff) <= tolerance ? 'flat' : diff > 0 ? 'up' : 'down'

  if (metric === 'usage') {
    const delta = Math.round(Math.abs(diff))
    if (direction === 'flat') return { direction, text: `近 ${usable.length} 晚使用时长基本持平。` }
    return {
      direction,
      text: `近 ${usable.length} 晚平均使用时长比前一段${direction === 'up' ? '多' : '少'} ${formatUsage(delta)}。`,
    }
  }

  const delta = Math.round(Math.abs(diff) * 10) / 10
  const unit = metric === 'leak' ? ' L/min' : ''
  if (direction === 'flat') {
    return { direction, text: `近 ${usable.length} 晚${META[metric].label}基本持平。` }
  }
  return {
    direction,
    text: `近 ${usable.length} 晚${META[metric].label}平均比前一段${direction === 'up' ? '高' : '低'} ${delta}${unit}。`,
  }
}

function termCardOf(id: string): TermCardView | null {
  const entry: KbEntry | undefined = SEED_ENTRIES.find((e) => e.kbId === id)
  if (!entry || !isUsable(entry)) return null
  return {
    kbId: entry.kbId,
    title: entry.title,
    plain: entry.plain,
    source: entry.source,
    version: entry.version,
  }
}

function causesOf(ids: string[]): CauseView[] {
  return ids
    .map((id) => SEED_ENTRIES.find((e) => e.kbId === id))
    .filter((e): e is KbEntry => e !== undefined && isUsable(e))
    .map((e) => ({ kbId: e.kbId, title: e.title, plain: e.plain }))
}

export interface MetricDetailInput {
  metric: MetricKey
  /** 近 N 夜指标，时间升序或降序均可（内部按日期重排） */
  nights: NightMetrics[]
  ruleVersion?: string
  windowNights?: number
}

export function buildMetricDetail(input: MetricDetailInput): MetricDetailView {
  const meta = META[input.metric]
  const windowNights = input.windowNights ?? DEFAULT_WINDOW_NIGHTS
  const sorted = [...input.nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate)).slice(-windowNights)

  const points: MetricPoint[] = sorted.map((n) => {
    const raw = isUsableNight(n) ? valueOf(input.metric, n) : null
    return {
      nightDate: n.nightDate,
      value: raw,
      display: displayOf(input.metric, raw),
      quality: n.quality,
    }
  })

  const values = points
    .map((p) => p.value)
    .filter((v): v is number => v !== null && Number.isFinite(v))
  const sampleNights = values.length
  const baselineRaw = computeBaseline({
    metric: input.metric,
    values,
    windowNights,
    absolute: meta.absolute,
  })
  const needed = nightsNeeded(values, windowNights)

  const baseline: BaselineView = {
    p50: baselineRaw.p50,
    p90: baselineRaw.p90,
    source: baselineRaw.source,
    sourceLabel: SOURCE_LABEL[baselineRaw.source],
    windowNights: baselineRaw.windowNights,
    nightsNeeded: needed,
    isAbsoluteFallback: baselineRaw.isAbsoluteFallback,
  }

  const lastValue = points.length > 0 ? points[points.length - 1]!.value : null
  const causes = causesOf(meta.causeKbIds)

  return {
    metric: input.metric,
    label: meta.label,
    unit: meta.unit,
    current: lastValue === null ? null : displayOf(input.metric, lastValue),
    points,
    sampleNights,
    windowNights,
    baseline,
    trend: trendOf(input.metric, points),
    termCard: termCardOf(meta.termKbId),
    causes,
    causesNote:
      causes.length > 0
        ? '以上为设备操作类自查条目，不是病因判断。'
        : '常见原因条目尚未准入，我不做推测；可以在对话里继续问，或带数据复诊。',
    ruleIds: meta.ruleIds,
    ruleVersion: input.ruleVersion ?? 'v1',
  }
}

export function isMetricKey(value: string): value is MetricKey {
  return (METRIC_KEYS as readonly string[]).includes(value)
}
