import { describe, expect, it } from 'vitest'
import {
  CALIBER_NOTE,
  MAX_MORNING_LINES,
  buildMorningSummary,
  type MorningInput,
} from '@/lib/scenarios/aa4-morning'
import { formatUsage, type NightMetrics } from '@/lib/rules/metrics'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { simulateNight } from '@/lib/telemetry/simulator'
import { buildWeeklyReport } from '@/lib/scenarios/aa5-weekly'

const NIGHT_DATE = '2026-03-11'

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

function input(over: Partial<MorningInput> = {}): MorningInput {
  return { nightDate: NIGHT_DATE, metrics: night(), ...over }
}

describe('AA-4 · 正常分支', () => {
  it('3 个核心指标 + 1 句结论 + 1 条建议 + 追问', () => {
    const s = buildMorningSummary(input())
    expect(s.branch).toBe('normal')
    expect(s.metrics.map((m) => m.key)).toEqual(['usage', 'ahi', 'leak'])
    expect(s.metrics.every((m) => m.available)).toBe(true)
    expect(s.conclusion).toBe('结论：良好')
    expect(s.advice.length).toBeGreaterThan(0)
    expect(s.followUps.length).toBeGreaterThan(0)
    expect(s.followUps.length).toBeLessThanOrEqual(3)
  })

  it('全篇不超过 5 行', () => {
    expect(MAX_MORNING_LINES).toBe(5)
    const s = buildMorningSummary(input())
    expect(s.lines.length).toBeLessThanOrEqual(MAX_MORNING_LINES)
  })

  it('数值与规则引擎同源（AC-09）', () => {
    const m = night()
    const s = buildMorningSummary(input({ metrics: m }))
    expect(s.metrics[0]!.value).toBe(formatUsage(m.usageMinutes))
    expect(s.metrics[1]!.value).toBe(String(m.ahi))
    expect(s.metrics[2]!.value).toBe(`${m.leakP95} L/min`)
  })

  it('AHI 不可算时不出 0 值', () => {
    const s = buildMorningSummary(input({ metrics: night({ ahi: null, leakP95: null }) }))
    expect(s.metrics[1]!.value).toBeNull()
    expect(s.metrics[1]!.available).toBe(false)
    expect(s.lines.join()).toContain('无有效数据')
    expect(s.lines.join()).not.toContain('AHI 0')
  })

  it('B 级数据标注样本晚数', () => {
    const s = buildMorningSummary(input({ metrics: night({ quality: 'B' }), sampleNights: 5 }))
    expect(s.lines.join()).toContain('样本 5 晚')
  })

  it('A 级数据不标样本晚数', () => {
    const s = buildMorningSummary(input())
    expect(s.lines.join()).not.toContain('样本')
  })
})

describe('AA-4 · 三类兜底分支（AC-12）', () => {
  it('设备离线', () => {
    const s = buildMorningSummary(input({ metrics: null, deviceOffline: true }))
    expect(s.branch).toBe('device_offline')
    expect(s.conclusion).toBeNull()
    expect(s.grade).toBeNull()
    expect(s.lines.join()).toContain('没有传上来')
    expect(s.metrics.every((m) => m.value === null)).toBe(true)
  })

  it('未使用', () => {
    const s = buildMorningSummary(input({ metrics: null, hasSegments: false }))
    expect(s.branch).toBe('not_used')
    expect(s.lines.join()).toContain('没有检测到佩戴记录')
    expect(s.advice.length).toBeGreaterThan(0)
  })

  it('数据质量不足', () => {
    const s = buildMorningSummary(input({ metrics: night({ quality: 'C' }) }))
    expect(s.branch).toBe('data_missing')
    expect(s.conclusion).toBeNull()
    expect(s.lines.join()).toContain('不出结论')
  })

  it('无数据时任何分支都不出现 0 值', () => {
    for (const over of [{ metrics: null, deviceOffline: true }, { metrics: null, hasSegments: false }, { metrics: night({ quality: 'D' }) }]) {
      const s = buildMorningSummary(input(over))
      for (const m of s.metrics) expect(m.value).toBeNull()
      expect(s.lines.join()).not.toMatch(/\b0\b/)
    }
  })

  it('缺失分支也给下一步动作', () => {
    const s = buildMorningSummary(input({ metrics: null, deviceOffline: true }))
    expect(s.advice.length).toBeGreaterThan(0)
    expect(s.lines.join()).toContain('下一步')
  })
})

describe('AA-4 · 溯源（AC-14）', () => {
  it('每条摘要可回溯到字段、时间范围与规则版本', () => {
    const s = buildMorningSummary(input({ ruleVersion: 'v3' }))
    expect(s.trace.fields).toEqual(['usageMinutes', 'ahi', 'leakP95'])
    expect(s.trace.range).toEqual({ from: NIGHT_DATE, to: NIGHT_DATE })
    expect(s.trace.ruleVersion).toBe('v3')
    expect(s.trace.quality).toBe('A')
  })

  it('口径不明处有标注', () => {
    const s = buildMorningSummary(input())
    expect(s.trace.caliberNote).toBe(CALIBER_NOTE)
  })

  it('抽查 20 条解读全部可追溯', () => {
    for (let i = 0; i < 20; i++) {
      const s = buildMorningSummary(
        input({
          metrics: night({ ahi: i % 3 === 0 ? null : 3 + i / 10, quality: i % 5 === 0 ? 'B' : 'A' }),
          sampleNights: 7,
        }),
      )
      expect(s.trace.range.from).toBe(NIGHT_DATE)
      expect(s.trace.ruleVersion.length).toBeGreaterThan(0)
      expect(s.trace.caliberNote.length).toBeGreaterThan(0)
      for (const row of s.metrics) {
        if (row.available) expect(s.trace.fields).toContain(row.field)
      }
    }
  })
})

describe('AA-4 · 三处口径一致（AC-09）', () => {
  it('摘要与周报对同一夜给出同一数值', () => {
    const segments = simulateNight({ nightDate: NIGHT_DATE, kind: 'normal', deviceSn: 'SIM-001', seed: 7 })
    const computed = computeNightMetrics(NIGHT_DATE, segments)
    const summary = buildMorningSummary({ nightDate: NIGHT_DATE, metrics: computed })
    const weekly = buildWeeklyReport({ nights: [computed] })

    expect(summary.metrics[1]!.value).toBe(computed.ahi === null ? null : String(computed.ahi))
    expect(weekly.sampleNights).toBe(computed.quality === 'A' || computed.quality === 'B' ? 1 : 0)
    expect(weekly.window).toEqual({ from: NIGHT_DATE, to: NIGHT_DATE })
  })

  it('时间窗与样本量口径一致', () => {
    const nights = [night({ nightDate: '2026-03-09' }), night({ nightDate: '2026-03-10' }), night()]
    const weekly = buildWeeklyReport({ nights })
    const summary = buildMorningSummary(input())
    expect(weekly.window.to).toBe(summary.nightDate)
    expect(weekly.sampleNights).toBe(3)
  })
})
