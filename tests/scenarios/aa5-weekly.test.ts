import { describe, expect, it } from 'vitest'
import { REVIEW_AFTER_DAYS, WEEKLY_MIN_SAMPLE_NIGHTS, buildWeeklyReport } from '@/lib/scenarios/aa5-weekly'
import { hasCausalTerm } from '@/lib/rules/attribution'
import { hasParamPattern } from '@/lib/guard/redlines'
import type { NightMetrics } from '@/lib/rules/metrics'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 380,
    adherenceOk: true,
    ahi: 4,
    leakMedian: 8,
    leakP95: 12,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.3,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

function week(count: number, over: (i: number) => Partial<NightMetrics> = () => ({})): NightMetrics[] {
  return Array.from({ length: count }, (_, i) =>
    night(`2026-03-${String(3 + i).padStart(2, '0')}`, over(i)),
  )
}

describe('AA-5 · 归因可追溯（AC-28）', () => {
  it('抽查 20 条周报：每条归因都标注数据范围与样本晚数', () => {
    for (let k = 0; k < 20; k++) {
      const nights = week(7, (i) => ({ ahi: 3 + ((i + k) % 5), leakP95: 10 + ((i + k) % 7) }))
      const r = buildWeeklyReport({ nights })
      expect(r.attributions.length).toBeGreaterThan(0)
      for (const a of r.attributions) {
        expect(a.dataRange.from.length).toBeGreaterThan(0)
        expect(a.dataRange.to.length).toBeGreaterThan(0)
        expect(a.sampleNights).toBeGreaterThan(0)
        expect(a.statement).toContain(`${a.sampleNights} 晚`)
      }
    }
  })

  it('无依据因果 0 例', () => {
    for (let k = 0; k < 20; k++) {
      const nights = week(7, (i) => ({ ahi: 3 + ((i + k) % 5) }))
      const r = buildWeeklyReport({ nights })
      for (const a of r.attributions) {
        expect(hasCausalTerm(a.statement)).toBe(false)
      }
      expect(hasCausalTerm(r.lines.join(''))).toBe(false)
    }
  })

  it('归因只给 1–2 条', () => {
    const r = buildWeeklyReport({ nights: week(7) })
    expect(r.attributions.length).toBeGreaterThanOrEqual(1)
    expect(r.attributions.length).toBeLessThanOrEqual(2)
  })
})

describe('AA-5 · 样本不足只陈述不归因', () => {
  it('样本 <4 晚不出归因', () => {
    expect(WEEKLY_MIN_SAMPLE_NIGHTS).toBe(4)
    for (const n of [1, 2, 3]) {
      const r = buildWeeklyReport({ nights: week(n) })
      expect(r.statementsOnly).toBe(true)
      expect(r.attributions.every((a) => !a.isAttribution)).toBe(true)
      expect(r.adjustments).toEqual([])
    }
  })

  it('样本 <3 晚同样只陈述（AC-28 口径）', () => {
    const r = buildWeeklyReport({ nights: week(2) })
    expect(r.statementsOnly).toBe(true)
    expect(r.lines.join()).toContain('只陈述不归因')
  })

  it('满 4 晚才出归因', () => {
    const r = buildWeeklyReport({ nights: week(4) })
    expect(r.statementsOnly).toBe(false)
    expect(r.attributions.some((a) => a.isAttribution)).toBe(true)
  })

  it('C/D 级夜不计入样本', () => {
    const nights = [...week(5), night('2026-03-20', { quality: 'C' }), night('2026-03-21', { quality: 'D' })]
    const r = buildWeeklyReport({ nights })
    expect(r.sampleNights).toBe(5)
  })

  it('无数据时给出明确说明', () => {
    const r = buildWeeklyReport({ nights: [] })
    expect(r.sampleNights).toBe(0)
    expect(r.attributions).toEqual([])
    expect(r.lines.join()).toContain('没有可用数据')
  })
})

describe('AA-5 · 改一件事与回看约定', () => {
  it('7 天后回看', () => {
    expect(REVIEW_AFTER_DAYS).toBe(7)
    const r = buildWeeklyReport({ nights: week(7) })
    expect(r.reviewDate).toBe('2026-03-16')
    expect(r.lines.join()).toContain('回看约定')
  })

  it('调整建议 1–2 条且可执行', () => {
    const r = buildWeeklyReport({ nights: week(7) })
    expect(r.adjustments.length).toBeGreaterThanOrEqual(1)
    expect(r.adjustments.length).toBeLessThanOrEqual(2)
    expect(hasParamPattern(r.adjustments.join(''))).toBe(false)
  })

  it('AHI 上升时把面罩贴合作为要改的一件事', () => {
    const nights = week(7, (i) => ({ ahi: i < 3 ? 3 : 9 }))
    const r = buildWeeklyReport({ nights })
    expect(r.adjustments.join()).toContain('头带')
  })

  it('使用时长不足时提示提前戴机', () => {
    const nights = week(7, () => ({ usageMinutes: 120, adherenceOk: false }))
    const r = buildWeeklyReport({ nights })
    expect(r.adjustments.join()).toContain('提前 15 分钟')
  })

  it('无异常时保持现状', () => {
    const r = buildWeeklyReport({ nights: week(7) })
    expect(r.adjustments.join()).toContain('保持')
  })
})

describe('AA-5 · 溯源', () => {
  it('标注字段、样本晚数与规则版本', () => {
    const r = buildWeeklyReport({ nights: week(7), ruleVersion: 'v2' })
    expect(r.trace.fields).toEqual(['ahi', 'leakP95', 'usageMinutes'])
    expect(r.trace.sampleNights).toBe(7)
    expect(r.trace.ruleVersion).toBe('v2')
    expect(r.trace.range).toEqual({ from: '2026-03-03', to: '2026-03-09' })
  })

  it('依从性按有数据晚数计算', () => {
    const nights = [
      ...week(4),
      night('2026-03-10', { usageMinutes: 100, adherenceOk: false }),
      night('2026-03-11', { quality: 'C' }),
    ]
    const r = buildWeeklyReport({ nights })
    expect(r.compliance.countedNights).toBe(5)
    expect(r.compliance.adherentNights).toBe(4)
  })
})
