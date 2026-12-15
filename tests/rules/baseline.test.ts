import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WINDOW_NIGHTS,
  computeBaseline,
  deviation,
  nightsNeeded,
} from '@/lib/rules/baseline'

function values(n: number, base = 4): number[] {
  return Array.from({ length: n }, (_, i) => base + (i % 5) * 0.2)
}

describe('computeBaseline · 个人基线', () => {
  it('14 晚可生成，用分位数', () => {
    const b = computeBaseline({ metric: 'ahi', values: values(14) })
    expect(b.source).toBe('self')
    expect(b.isAbsoluteFallback).toBe(false)
    expect(b.windowNights).toBe(DEFAULT_WINDOW_NIGHTS)
    expect(b.p50).toBeLessThanOrEqual(b.p90)
  })

  it('只用最近 14 晚', () => {
    const recent = Array.from({ length: 14 }, () => 10)
    const old = Array.from({ length: 10 }, () => 1)
    const b = computeBaseline({ metric: 'ahi', values: [...old, ...recent] })
    expect(b.p50).toBe(10)
  })

  it('夜数不足回退绝对标准并标注', () => {
    const b = computeBaseline({
      metric: 'ahi',
      values: values(5),
      absolute: { p50: 5, p90: 15 },
    })
    expect(b.source).toBe('absolute')
    expect(b.isAbsoluteFallback).toBe(true)
    expect(b.p50).toBe(5)
    expect(b.p90).toBe(15)
    expect(b.windowNights).toBe(5)
  })

  it('无绝对标准时回退为 0 且仍标注', () => {
    const b = computeBaseline({ metric: 'ahi', values: values(3) })
    expect(b.isAbsoluteFallback).toBe(true)
    expect(b.p50).toBe(0)
  })

  it('医生值优先且冻结', () => {
    const b = computeBaseline({
      metric: 'ahi',
      values: values(30),
      doctorBaseline: { p50: 6, p90: 12 },
    })
    expect(b.source).toBe('doctor')
    expect(b.frozen).toBe(true)
    expect(b.p50).toBe(6)
    expect(b.isAbsoluteFallback).toBe(false)
  })

  it('医生值在夜数不足时同样优先', () => {
    const b = computeBaseline({
      metric: 'ahi',
      values: [],
      doctorBaseline: { p50: 6, p90: 12 },
      absolute: { p50: 5, p90: 15 },
    })
    expect(b.source).toBe('doctor')
    expect(b.p50).toBe(6)
  })

  it('过滤非有限值', () => {
    const b = computeBaseline({
      metric: 'ahi',
      values: [...values(13), Number.NaN],
      absolute: { p50: 5, p90: 15 },
    })
    expect(b.isAbsoluteFallback).toBe(true)
  })

  it('自定义窗口', () => {
    const b = computeBaseline({ metric: 'ahi', values: values(7), windowNights: 7 })
    expect(b.source).toBe('self')
    expect(b.windowNights).toBe(7)
  })
})

describe('nightsNeeded', () => {
  it('还差多少晚', () => {
    expect(nightsNeeded(values(10))).toBe(4)
    expect(nightsNeeded(values(14))).toBe(0)
    expect(nightsNeeded(values(20))).toBe(0)
    expect(nightsNeeded([])).toBe(14)
  })
})

describe('deviation', () => {
  const base = computeBaseline({ metric: 'ahi', values: Array.from({ length: 14 }, () => 4) })

  it('高于基线', () => {
    const d = deviation(6, base)
    expect(d.above).toBe(true)
    expect(d.ratio).toBeCloseTo(1.5, 3)
  })

  it('低于基线', () => {
    expect(deviation(2, base).above).toBe(false)
  })

  it('超过 P90', () => {
    expect(deviation(base.p90 + 1, base).aboveP90).toBe(true)
    expect(deviation(base.p50, base).aboveP90).toBe(false)
  })

  it('基线为 0 时不除零', () => {
    const zero = computeBaseline({ metric: 'x', values: [] })
    expect(deviation(5, zero)).toEqual({ ratio: 0, above: false, aboveP90: false })
  })
})
