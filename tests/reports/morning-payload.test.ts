import { describe, expect, it } from 'vitest'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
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

function payload(over: Partial<NightMetrics> = {}, sampleNights = 1, lastUpdate: string | null = '07:10') {
  const summary = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: night(over), sampleNights })
  return buildMorningReportPayload(summary, lastUpdate, sampleNights)
}

describe('D-03 · 晨间摘要接口载荷复用 AA-4', () => {
  it('正常夜输出规则引擎指标，不重算', () => {
    const p = payload()
    expect(p.branch).toBe('normal')
    expect(p.usage).toBe('6 小时 12 分')
    expect(p.ahi).toBe('4.1')
    expect(p.leakP95).toBe('12.3 L/min')
    expect(p.grade).toBe('GOOD')
  })

  it('DQ-D 不再输出使用时长，三项均为 null', () => {
    const p = payload({ quality: 'D' })
    expect(p.branch).toBe('not_reported')
    expect(p.usage).toBeNull()
    expect(p.ahi).toBeNull()
    expect(p.leakP95).toBeNull()
    expect(p.grade).toBeNull()
    expect(p.lines.join('')).toContain('未上报')
  })

  it('样本晚数按调用方传入的 14 天窗口取值', () => {
    const p = payload({ quality: 'B' }, 6)
    expect(p.sampleNights).toBe(6)
    expect(p.trace.sampleNights).toBe(6)
    expect(p.lines.at(-1)).toContain('样本 6 晚')
  })

  it('缺少更新时间返回 null，不使用「—」占位', () => {
    const p = payload({}, 1, null)
    expect(p.lastUpdate).toBeNull()
  })
})
