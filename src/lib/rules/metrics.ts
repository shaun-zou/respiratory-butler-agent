/**
 * 治疗夜指标计算（T2-1）。
 *
 * 字段口径以修订稿 §10.7 B 组（FD-30 ~ FD-39）为准。
 * 全部为纯函数，不依赖模型；同一夜两次重算结果必须一致。
 */

import type { DataQuality } from '@/lib/types'
import { assessQuality } from '@/lib/rules/quality'
import { sortSegments } from '@/lib/telemetry/ingest'
import {
  PARSE_ERROR,
  UNSUPPORTED,
  isUnavailable,
  type Maybe,
  type TelemetrySegment,
} from '@/lib/telemetry/fields'
import { deriveNightSpo2LowMinutes } from '@/lib/rules/spo2'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'

/** 中断判定：段间空档 ≥5 分钟计一次 */
export const INTERRUPTION_GAP_MINUTES = 5

export interface NightMetrics {
  nightDate: string
  /** FD-30 */
  usageMinutes: number
  /** FD-31 每晚 ≥4 小时 */
  adherenceOk: boolean
  /** FD-32 夜级 AHI；不可算时为 null */
  ahi: number | null
  leakMedian: number | null
  /** FD-33 */
  leakP95: number | null
  pressureAvg: number | null
  pressureP95: number | null
  /** FD-34 */
  interruptions: number
  /**
   * DATA-02 整夜血氧低于阈值累计分钟。
   * - number：可算出的分钟数（阈值取 thresholds.spo2LowThreshold）；
   * - 'unsupported'：机型无血氧能力；
   * - 'parse_error'：原始样本解析失败；
   * - null：无样本或 C/D 级质量，不出结论（禁止写 0）。
   */
  spo2LowMinutes?: Maybe<number>
  sampleHours: number
  segmentCount: number
  quality: DataQuality
  /** FD-38 */
  isBackfilled: boolean
}

export interface ComputeOptions {
  thresholds?: Thresholds
  /**
   * 是否把补觉段纳入计算。
   * 默认 false：补觉不并入治疗夜达标判定（DR-04），单独记账时传 true。
   */
  includeNap?: boolean
}

function numeric(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function segmentMinutes(s: TelemetrySegment): number {
  const declared = numeric(s.usageMinutes)
  if (declared !== null) return declared
  if (isUnavailable(s.usageMinutes)) return 0
  return Math.max(0, Math.round((s.endTs.getTime() - s.startTs.getTime()) / 60000))
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

/** 按时长加权的分位数 */
export function weightedPercentile(
  items: Array<{ value: number; weight: number }>,
  p: number,
): number | null {
  const valid = items.filter((i) => Number.isFinite(i.value) && i.weight > 0)
  if (valid.length === 0) return null
  const sorted = [...valid].sort((a, b) => a.value - b.value)
  const total = sorted.reduce((acc, i) => acc + i.weight, 0)
  if (total <= 0) return null

  const target = total * p
  let acc = 0
  for (const item of sorted) {
    acc += item.weight
    if (acc >= target) return item.value
  }
  return sorted[sorted.length - 1]!.value
}

/** 按时长加权的均值 */
export function weightedMean(items: Array<{ value: number; weight: number }>): number | null {
  const valid = items.filter((i) => Number.isFinite(i.value) && i.weight > 0)
  if (valid.length === 0) return null
  const totalWeight = valid.reduce((acc, i) => acc + i.weight, 0)
  if (totalWeight <= 0) return null
  const sum = valid.reduce((acc, i) => acc + i.value * i.weight, 0)
  return sum / totalWeight
}

function weighted(items: Array<{ raw: unknown; weight: number }>): Array<{ value: number; weight: number }> {
  return items
    .map((i) => ({ value: numeric(i.raw), weight: i.weight }))
    .filter((i): i is { value: number; weight: number } => i.value !== null)
}

/**
 * 计算一夜的指标。
 *
 * 只计入该治疗夜的段（is_nap = false），补觉不并入达标判定（DR-04）。
 */
export function computeNightMetrics(
  nightDate: string,
  allSegments: TelemetrySegment[],
  opts: ComputeOptions = {},
): NightMetrics {
  const th = opts.thresholds ?? DEFAULT_THRESHOLDS
  const segments = sortSegments(
    allSegments.filter(
      (s) => s.nightDate === nightDate && (opts.includeNap === true || s.isNap !== true),
    ),
  )

  const { quality } = assessQuality(segments)

  const usageMinutes = segments.reduce((acc, s) => acc + segmentMinutes(s), 0)
  const sampleHours = usageMinutes / 60

  const withWeight = segments.map((s) => ({ seg: s, weight: segmentMinutes(s) }))

  // AHI：各段事件数之和 ÷ 总使用小时；等价于按时长加权的均值
  const ahiRaw = weightedMean(weighted(withWeight.map((w) => ({ raw: w.seg.eventIndex, weight: w.weight }))))

  const leakMedian = weightedPercentile(
    weighted(withWeight.map((w) => ({ raw: w.seg.leakMedian, weight: w.weight }))),
    0.5,
  )
  const leakP95 = weightedPercentile(
    weighted(withWeight.map((w) => ({ raw: w.seg.leakP95, weight: w.weight }))),
    0.95,
  )
  const pressureAvg = weightedMean(
    weighted(withWeight.map((w) => ({ raw: w.seg.pressureAvg, weight: w.weight }))),
  )
  const pressureP95 = weightedPercentile(
    weighted(withWeight.map((w) => ({ raw: w.seg.pressureP95, weight: w.weight }))),
    0.95,
  )

  // 中断次数：相邻段空档 ≥5 分钟计一次
  let interruptions = 0
  for (let i = 1; i < segments.length; i++) {
    const gapMin = (segments[i]!.startTs.getTime() - segments[i - 1]!.endTs.getTime()) / 60000
    if (gapMin >= INTERRUPTION_GAP_MINUTES) interruptions += 1
  }

  // 质量不足时不出指数（缺失即沉默）
  const canReport = quality === 'A' || quality === 'B'
  const isBackfilled = segments.some(
    (s) => s.ingestedAt.getTime() - s.endTs.getTime() > 12 * 3600 * 1000,
  )

  // DATA-02：从原始血氧分钟样本推导整夜低氧分钟；阈值只取 thresholds
  const spo2 = deriveNightSpo2LowMinutes(segments, { thresholds: th })
  const spo2LowMinutes: Maybe<number> =
    spo2.status === 'unsupported'
      ? UNSUPPORTED
      : spo2.status === 'parse_error'
        ? PARSE_ERROR
        : spo2.status === 'ok' && canReport
          ? spo2.minutes
          : null

  return {
    nightDate,
    usageMinutes,
    adherenceOk: usageMinutes >= th.adherenceMinMinutes,
    ahi: canReport && ahiRaw !== null ? round1(ahiRaw) : null,
    leakMedian: canReport && leakMedian !== null ? round1(leakMedian) : null,
    leakP95: canReport && leakP95 !== null ? round1(leakP95) : null,
    pressureAvg: canReport && pressureAvg !== null ? round1(pressureAvg) : null,
    pressureP95: canReport && pressureP95 !== null ? round1(pressureP95) : null,
    interruptions,
    spo2LowMinutes,
    sampleHours: Math.round(sampleHours * 100) / 100,
    segmentCount: segments.length,
    quality,
    isBackfilled,
  }
}

/** 使用时长的展示形式：X 小时 Y 分 */
export function formatUsage(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  if (h === 0) return `${m} 分钟`
  if (m === 0) return `${h} 小时`
  return `${h} 小时 ${m} 分`
}

/**
 * 依从性（FD-35）：达标晚数 ÷ 有数据晚数。
 * 分母不含无数据日，也不含 C/D 级夜（AC-12）。
 */
export function computeCompliance(
  nights: Array<{ adherenceOk: boolean; quality: DataQuality }>,
  minRatio = DEFAULT_THRESHOLDS.adherenceMinRatio,
): { ratio: number; adherentNights: number; countedNights: number; ok: boolean } {
  const counted = nights.filter((n) => n.quality === 'A' || n.quality === 'B')
  const adherent = counted.filter((n) => n.adherenceOk)
  const ratio = counted.length === 0 ? 0 : adherent.length / counted.length
  return {
    ratio: Math.round(ratio * 1000) / 1000,
    adherentNights: adherent.length,
    countedNights: counted.length,
    ok: counted.length > 0 && ratio >= minRatio,
  }
}
