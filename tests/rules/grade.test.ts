import { describe, expect, it } from 'vitest'
import { gradeNight, type GradeInput } from '@/lib/rules/grade'
import { computeBaseline } from '@/lib/rules/baseline'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

const GOOD: GradeInput = {
  usageMinutes: 420,
  adherenceOk: true,
  ahi: 3.6,
  leakP95: 18,
  spo2LowMinutes: 0,
  quality: 'A',
  complianceOk: true,
}

const AHI_BASE = computeBaseline({ metric: 'ahi', values: Array.from({ length: 14 }, () => 3.6) })

describe('gradeNight · 只出三档', () => {
  it('全部正常为 GOOD', () => {
    const r = gradeNight(GOOD)
    expect(r.grade).toBe('GOOD')
    expect(r.reasons).toEqual([])
  })

  it('结果只可能是三档之一或 null', () => {
    const grades = new Set<string | null>()
    const cases: GradeInput[] = [
      GOOD,
      { ...GOOD, adherenceOk: false },
      { ...GOOD, ahi: 15, consecutiveHighAhiNights: 3 },
      { ...GOOD, quality: 'C' },
    ]
    for (const c of cases) grades.add(gradeNight(c).grade)
    for (const g of grades) {
      expect(['GOOD', 'WATCH', 'ACTION', null]).toContain(g)
    }
  })
})

describe('gradeNight · C/D 级不出分档（缺失即沉默）', () => {
  it.each(['C', 'D'] as const)('质量 %s 不出分档', (quality) => {
    const r = gradeNight({ ...GOOD, quality })
    expect(r.grade).toBeNull()
    expect(r.reasons).toEqual([])
  })
})

describe('gradeNight · WATCH', () => {
  it('单夜 AHI 高于个人基线', () => {
    const r = gradeNight({ ...GOOD, ahi: 4.5, ahiBaseline: AHI_BASE })
    expect(r.grade).toBe('WATCH')
    expect(r.reasons.some((x) => x.code === 'AHI_ABOVE_BASELINE')).toBe(true)
  })

  it('漏气偏高', () => {
    const r = gradeNight({ ...GOOD, leakP95: DEFAULT_THRESHOLDS.leakP95Watch + 1 })
    expect(r.grade).toBe('WATCH')
    expect(r.reasons.some((x) => x.code === 'LEAK_HIGH')).toBe(true)
  })

  it('当晚使用不足', () => {
    const r = gradeNight({ ...GOOD, usageMinutes: 180, adherenceOk: false })
    expect(r.grade).toBe('WATCH')
    expect(r.reasons.some((x) => x.code === 'SHORT_USAGE')).toBe(true)
  })

  it('基线未建立时不因「高于基线」判 WATCH', () => {
    const abs = computeBaseline({ metric: 'ahi', values: [], absolute: { p50: 3, p90: 6 } })
    const r = gradeNight({ ...GOOD, ahi: 4, ahiBaseline: abs })
    expect(r.grade).toBe('GOOD')
  })
})

describe('gradeNight · ACTION', () => {
  it('持续高 AHI', () => {
    const r = gradeNight({
      ...GOOD,
      ahi: DEFAULT_THRESHOLDS.highAhiAbsolute,
      consecutiveHighAhiNights: DEFAULT_THRESHOLDS.highAhiConsecutiveNights,
    })
    expect(r.grade).toBe('ACTION')
    expect(r.reasons.some((x) => x.code === 'HIGH_AHI_PERSISTENT')).toBe(true)
  })

  it('AHI 高但未连续够晚数只算 WATCH', () => {
    const r = gradeNight({
      ...GOOD,
      ahi: 15,
      consecutiveHighAhiNights: 1,
      ahiBaseline: AHI_BASE,
    })
    expect(r.grade).toBe('WATCH')
  })

  it('血氧异常', () => {
    const r = gradeNight({ ...GOOD, spo2LowMinutes: DEFAULT_THRESHOLDS.spo2LowMinutes })
    expect(r.grade).toBe('ACTION')
    expect(r.reasons.some((x) => x.code === 'SPO2_LOW')).toBe(true)
  })

  it('依从性持续不达标', () => {
    const r = gradeNight({ ...GOOD, complianceOk: false })
    expect(r.grade).toBe('ACTION')
    expect(r.reasons.some((x) => x.code === 'ADHERENCE_FAIL')).toBe(true)
  })

  it('ACTION 优先于 WATCH 且同时列出两类原因', () => {
    const r = gradeNight({
      ...GOOD,
      spo2LowMinutes: 20,
      adherenceOk: false,
      usageMinutes: 180,
    })
    expect(r.grade).toBe('ACTION')
    expect(r.reasons.some((x) => x.code === 'SPO2_LOW')).toBe(true)
    expect(r.reasons.some((x) => x.code === 'SHORT_USAGE')).toBe(true)
  })
})

describe('gradeNight · 可追溯', () => {
  it('每条原因都带字段与说明', () => {
    const r = gradeNight({
      ...GOOD,
      ahi: 15,
      consecutiveHighAhiNights: 3,
      adherenceOk: false,
      usageMinutes: 100,
    })
    expect(r.reasons.length).toBeGreaterThan(0)
    for (const reason of r.reasons) {
      expect(reason.field.length).toBeGreaterThan(0)
      expect(reason.detail.length).toBeGreaterThan(0)
      expect(reason.code.length).toBeGreaterThan(0)
    }
  })

  it('不出现「正常/异常/严重/轻度」等词', () => {
    const r = gradeNight({ ...GOOD, ahi: 15, consecutiveHighAhiNights: 3 })
    for (const reason of r.reasons) {
      for (const banned of ['正常', '异常', '严重', '轻度']) {
        expect(reason.detail).not.toContain(banned)
      }
    }
  })
})
