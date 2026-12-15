/**
 * AA-5 周报归因与「改一件事」（FR-RPT-02，AC-28）。
 *
 * 1–2 条归因 + 7 天后回看约定 + 1–2 条可执行调整。
 * 硬约束：每条归因标注数据范围与样本晚数；无依据因果 0 例；样本不足只陈述不归因。
 */

import { attribute, type Attribution } from '@/lib/rules/attribution'
import { computeCompliance, type NightMetrics } from '@/lib/rules/metrics'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'

/** 周报出归因所需的最少样本晚数（PG-04：<4 晚不出归因，比 AC-28 的 3 晚更严） */
export const WEEKLY_MIN_SAMPLE_NIGHTS = 4

/** 回看约定：7 天后 */
export const REVIEW_AFTER_DAYS = 7

export interface WeeklyInput {
  nights: NightMetrics[]
  ruleVersion?: string
  thresholds?: Thresholds
}

export interface WeeklyReport {
  window: { from: string; to: string }
  /** 有效样本晚数（仅 A/B 级） */
  sampleNights: number
  attributions: Attribution[]
  /** 样本不足：只陈述不归因 */
  statementsOnly: boolean
  /** 改一件事：1–2 条可执行调整 */
  adjustments: string[]
  /** 回看约定日期 */
  reviewDate: string
  lines: string[]
  compliance: { ratio: number; adherentNights: number; countedNights: number; ok: boolean }
  trace: { fields: string[]; sampleNights: number; ruleVersion: string; range: { from: string; to: string } }
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function halfAverage(values: Array<{ nightDate: string; value: number }>): { before: number; after: number } {
  const sorted = [...values].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const half = Math.floor(sorted.length / 2)
  const avg = (xs: typeof sorted) => (xs.length === 0 ? 0 : xs.reduce((a, v) => a + v.value, 0) / xs.length)
  return { before: avg(sorted.slice(0, half)), after: avg(sorted.slice(sorted.length - half)) }
}

export function buildWeeklyReport(input: WeeklyInput): WeeklyReport {
  const th = input.thresholds ?? DEFAULT_THRESHOLDS
  const ruleVersion = input.ruleVersion ?? 'v1'

  const sorted = [...input.nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const usable = sorted.filter((n) => n.quality === 'A' || n.quality === 'B')
  const sampleNights = usable.length
  const from = sorted[0]?.nightDate ?? ''
  const to = sorted[sorted.length - 1]?.nightDate ?? ''

  const compliance = computeCompliance(
    usable.map((n) => ({ adherenceOk: n.adherenceOk, quality: n.quality })),
    th.adherenceMinRatio,
  )

  const ahiValues = usable
    .filter((n) => n.ahi !== null)
    .map((n) => ({ nightDate: n.nightDate, value: n.ahi as number }))
  const leakValues = usable
    .filter((n) => n.leakP95 !== null)
    .map((n) => ({ nightDate: n.nightDate, value: n.leakP95 as number }))
  const usageValues = usable.map((n) => ({ nightDate: n.nightDate, value: n.usageMinutes }))

  const statementsOnly = sampleNights < WEEKLY_MIN_SAMPLE_NIGHTS

  const attributions: Attribution[] = []
  if (sampleNights > 0) {
    attributions.push(
      attribute({
        metric: 'AHI',
        values: ahiValues,
        concurrent: { label: '漏气 P95', values: leakValues },
        minSampleNights: WEEKLY_MIN_SAMPLE_NIGHTS,
      }),
    )
    if (!statementsOnly) {
      attributions.push(
        attribute({
          metric: '使用时长（分钟）',
          values: usageValues,
          minSampleNights: WEEKLY_MIN_SAMPLE_NIGHTS,
        }),
      )
    }
  }

  const adjustments: string[] = []
  if (!statementsOnly) {
    const ahiTrend = halfAverage(ahiValues)
    const shortNights = usable.filter((n) => !n.adherenceOk).length
    if (ahiValues.length >= WEEKLY_MIN_SAMPLE_NIGHTS && ahiTrend.after > ahiTrend.before) {
      adjustments.push('这周只改一件事：每晚戴机前重新调整一次头带。')
    }
    if (shortNights >= th.shortNightCount7d) {
      adjustments.push('把戴机时间提前 15 分钟，先保证每晚戴够 4 小时。')
    }
    if (adjustments.length === 0) {
      adjustments.push('保持现在的佩戴方式，下周继续回看。')
    }
  }

  const reviewDate = to === '' ? '' : addDays(to, REVIEW_AFTER_DAYS)

  const lines: string[] = []
  if (from !== '') {
    lines.push(`统计区间：${from === to ? from : `${from} 至 ${to}`}（有效样本 ${sampleNights} 晚）`)
  } else {
    lines.push('本周没有可用数据。')
  }
  for (const a of attributions) lines.push(a.statement)
  lines.push(
    statementsOnly
      ? `样本不足 ${WEEKLY_MIN_SAMPLE_NIGHTS} 晚，这周只陈述不归因，继续记录。`
      : `改一件事：${adjustments.join('')}`,
  )
  if (reviewDate !== '') lines.push(`回看约定：${reviewDate} 我们一起回看这一周的变化。`)

  return {
    window: { from, to },
    sampleNights,
    attributions,
    statementsOnly,
    adjustments: adjustments.slice(0, 2),
    reviewDate,
    lines,
    compliance,
    trace: {
      fields: ['ahi', 'leakP95', 'usageMinutes'],
      sampleNights,
      ruleVersion,
      range: { from, to },
    },
  }
}
