import { describe, expect, it } from 'vitest'
import {
  buildMorningSummary,
  missingMetricText,
  sampleNightsOf,
} from '@/lib/scenarios/aa4-morning'
import type { NightMetrics } from '@/lib/rules/metrics'

const NIGHT_DATE = '2026-03-31'

function night(over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: NIGHT_DATE,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

describe('D-03 · DQ-D 不出指标', () => {
  it('D 级按 PRD 显示未上报，三项指标全部为空', () => {
    const s = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: night({ quality: 'D' }) })
    expect(s.branch).toBe('not_reported')
    expect(s.lines.join('')).toContain('未上报')
    expect(s.metrics.every((m) => m.value === null && m.available === false)).toBe(true)
    expect(s.grade).toBeNull()
    expect(s.reasons).toEqual([])
    expect(missingMetricText(s.branch)).toBe('未上报')
  })

  it('C 级仍为不出结论，不退回 0 值', () => {
    const s = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: night({ quality: 'C' }) })
    expect(s.branch).toBe('data_missing')
    expect(s.lines.join('')).toContain('不出结论')
    expect(s.metrics.every((m) => m.value === null)).toBe(true)
    expect(missingMetricText(s.branch)).toBe('无有效数据')
  })
})

describe('D-03 · 样本晚数', () => {
  it('只统计 A/B 级夜', () => {
    const nights = [
      night({ nightDate: '2026-03-27' }),
      night({ nightDate: '2026-03-28', quality: 'B' }),
      night({ nightDate: '2026-03-29', quality: 'C' }),
      night({ nightDate: '2026-03-30', quality: 'D' }),
    ]
    expect(sampleNightsOf(nights)).toBe(2)
  })

  it('B 级摘要标注实际样本晚数，不再固定为 1', () => {
    const s = buildMorningSummary({
      nightDate: NIGHT_DATE,
      metrics: night({ quality: 'B' }),
      sampleNights: 6,
    })
    expect(s.branch).toBe('normal')
    expect(s.trace.sampleNights).toBe(6)
    expect(s.lines.at(-1)).toContain('样本 6 晚')
  })
})
