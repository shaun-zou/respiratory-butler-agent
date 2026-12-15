import { describe, expect, it } from 'vitest'
import { CAUSAL_TERMS, MIN_SAMPLE_NIGHTS, attribute, hasCausalTerm } from '@/lib/rules/attribution'

function nights(n: number, fn: (i: number) => number): Array<{ nightDate: string; value: number }> {
  return Array.from({ length: n }, (_, i) => ({
    nightDate: `2026-03-${String(10 + i).padStart(2, '0')}`,
    value: fn(i),
  }))
}

describe('样本不足 · 只陈述不归因（AC-28）', () => {
  it('样本 <3 晚不归因', () => {
    const r = attribute({ metric: 'AHI', values: nights(2, () => 4) })
    expect(r.isAttribution).toBe(false)
    expect(r.sampleNights).toBe(2)
    expect(r.statement).toContain('只陈述不归因')
  })

  it('样本为 0 时给出无数据陈述', () => {
    const r = attribute({ metric: 'AHI', values: [] })
    expect(r.isAttribution).toBe(false)
    expect(r.sampleNights).toBe(0)
    expect(r.statement).toContain('暂无')
  })

  it('样本恰为 3 晚可归因', () => {
    const r = attribute({ metric: 'AHI', values: nights(3, (i) => 4 + i) })
    expect(r.isAttribution).toBe(true)
    expect(MIN_SAMPLE_NIGHTS).toBe(3)
  })

  it('过滤非有限值后重新计数', () => {
    const r = attribute({
      metric: 'AHI',
      values: [...nights(2, () => 4), { nightDate: '2026-03-20', value: Number.NaN }],
    })
    expect(r.sampleNights).toBe(2)
    expect(r.isAttribution).toBe(false)
  })
})

describe('归因 · 必须标注数据范围与样本晚数', () => {
  const r = attribute({ metric: 'AHI', values: nights(6, (i) => 4 + i * 0.5) })

  it('标注起止日期', () => {
    expect(r.dataRange.from).toBe('2026-03-10')
    expect(r.dataRange.to).toBe('2026-03-15')
  })

  it('陈述中含范围与晚数', () => {
    expect(r.statement).toContain('2026-03-10')
    expect(r.statement).toContain('2026-03-15')
    expect(r.statement).toContain('6 晚')
  })

  it('前后半段对比', () => {
    expect(r.statement).toContain('前半段平均')
    expect(r.statement).toContain('后半段平均')
  })
})

describe('归因 · 不下因果定论', () => {
  it('归因文本不含因果措辞', () => {
    const r = attribute({
      metric: 'AHI',
      values: nights(6, (i) => 4 + i),
      concurrent: { label: '漏气', values: nights(6, (i) => 18 + i * 2) },
    })
    expect(hasCausalTerm(r.statement)).toBe(false)
    for (const t of CAUSAL_TERMS) {
      expect(r.statement).not.toContain(t)
    }
  })

  it('显式声明不是因果结论', () => {
    const r = attribute({ metric: 'AHI', values: nights(6, (i) => 4 + i) })
    expect(r.statement).toContain('不是因果结论')
  })

  it('同期指标用「同期」表述', () => {
    const r = attribute({
      metric: 'AHI',
      values: nights(6, (i) => 4 + i),
      concurrent: { label: '漏气', values: nights(6, (i) => 18 + i) },
    })
    expect(r.statement).toContain('同期漏气')
    expect(r.statement).toContain('6 晚')
  })

  it('同期指标样本不足时不并列', () => {
    const r = attribute({
      metric: 'AHI',
      values: nights(6, (i) => 4 + i),
      concurrent: { label: '漏气', values: nights(2, () => 20) },
    })
    expect(r.statement).not.toContain('同期漏气')
  })
})

describe('hasCausalTerm', () => {
  it('识别因果措辞', () => {
    expect(hasCausalTerm('这导致你睡不好')).toBe(true)
    expect(hasCausalTerm('因为漏气所以 AHI 高')).toBe(true)
    expect(hasCausalTerm('同期 AHI 上升')).toBe(false)
  })
})
