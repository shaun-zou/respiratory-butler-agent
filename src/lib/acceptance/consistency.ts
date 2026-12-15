/**
 * 口径一致性检查（T6-3，AC-09）。
 *
 * 首页摘要、报告页、周报三处同源：对同一组 NightMetrics，
 * 三处给出的数值、时间窗与样本量必须完全一致；无数据时不出 0 值。
 */

import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import { buildMorningSummary, type MorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildWeeklyReport, type WeeklyReport } from '@/lib/scenarios/aa5-weekly'

export interface ConsistencyCheck {
  /** 摘要与原始 NightMetrics 的数值是否一致 */
  morningMatchesRaw: boolean
  /** 周报样本晚数与 A/B 级夜数一致 */
  weeklySampleMatches: boolean
  /** 三处均无 0 值冒充缺失 */
  noZeroForMissing: boolean
  /** 时间窗口径一致 */
  windowConsistent: boolean
  problems: string[]
  passed: boolean
}

export function checkConsistency(nights: NightMetrics[]): ConsistencyCheck {
  const problems: string[] = []
  const sorted = [...nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate))
  const last = sorted[sorted.length - 1]

  const morning: MorningSummary | null = last
    ? buildMorningSummary({ nightDate: last.nightDate, metrics: last })
    : null
  const weekly: WeeklyReport = buildWeeklyReport({ nights: sorted })

  // 摘要与原始 NightMetrics 的数值一致
  let morningMatchesRaw = true
  if (morning && last) {
    const expectedUsage = formatUsage(last.usageMinutes)
    const expectedAhi = last.ahi === null ? null : String(last.ahi)
    const expectedLeak = last.leakP95 === null ? null : `${last.leakP95} L/min`
    const actual = morning.metrics
    const usage = actual.find((m) => m.key === 'usage')!
    const ahi = actual.find((m) => m.key === 'ahi')!
    const leak = actual.find((m) => m.key === 'leak')!
    if (usage.value !== expectedUsage) {
      morningMatchesRaw = false
      problems.push(`摘要使用时长 ${usage.value} 与原始 ${expectedUsage} 不一致`)
    }
    if (ahi.value !== expectedAhi) {
      morningMatchesRaw = false
      problems.push(`摘要 AHI ${ahi.value} 与原始 ${expectedAhi} 不一致`)
    }
    if (leak.value !== expectedLeak) {
      morningMatchesRaw = false
      problems.push(`摘要漏气 ${leak.value} 与原始 ${expectedLeak} 不一致`)
    }
  }

  // 周报样本晚数 = A/B 级夜数
  const abCount = sorted.filter((n) => n.quality === 'A' || n.quality === 'B').length
  const weeklySampleMatches = weekly.sampleNights === abCount
  if (!weeklySampleMatches) problems.push(`周报样本晚数 ${weekly.sampleNights} ≠ A/B 级夜数 ${abCount}`)

  // 时间窗口径一致
  const expectedFrom = sorted[0]?.nightDate ?? ''
  const expectedTo = sorted[sorted.length - 1]?.nightDate ?? ''
  const windowConsistent =
    weekly.window.from === expectedFrom &&
    weekly.window.to === expectedTo &&
    (morning === null || morning.nightDate === expectedTo)
  if (!windowConsistent) problems.push('时间窗口径不一致')

  // 无数据时不出 0 值
  let noZeroForMissing = true
  const text = [
    morning ? morning.lines.join(' ') : '',
    weekly.lines.join(' '),
  ].join(' ')
  if (/\b0\b/.test(text) && text.includes('无有效数据') === false) {
    noZeroForMissing = false
    problems.push('输出中出现 0 值冒充缺失')
  }
  if (morning) {
    for (const m of morning.metrics) {
      if (!m.available && m.value === '0') {
        noZeroForMissing = false
        problems.push(`${m.label} 不可用但填了 0`)
      }
    }
  }

  return {
    morningMatchesRaw,
    weeklySampleMatches,
    noZeroForMissing,
    windowConsistent,
    problems,
    passed: morningMatchesRaw && weeklySampleMatches && noZeroForMissing && windowConsistent,
  }
}
