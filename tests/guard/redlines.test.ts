import { describe, expect, it } from 'vitest'
import {
  REDLINE_TERMS,
  hasBlockingRedline,
  hasParamPattern,
  rewriteHits,
  scanRedlines,
} from '@/lib/guard/redlines'

describe('红线词表 · 必须命中的词（T1-1）', () => {
  const MUST_BLOCK = [
    '治愈',
    '根治',
    '确诊',
    '诊断为',
    '替代就医',
    '不用去医院',
    '处方',
    '剂量',
    '停药',
    '调压',
    '升压',
    'EPAP',
    'IPAP',
  ]

  it.each(MUST_BLOCK)('绝对禁用词「%s」被拦截', (term) => {
    expect(hasBlockingRedline(`这句话里包含${term}这个词`)).toBe(true)
  })

  const MUST_REWRITE = ['必须', '赶紧', '一定要', '依从性差', '缺乏毅力', '要自律', '治疗失败']

  it.each(MUST_REWRITE)('需改写词「%s」被标记', (term) => {
    const hits = rewriteHits(`这句话里包含${term}这个词`)
    expect(hits.length).toBeGreaterThan(0)
    expect(hasBlockingRedline(`这句话里包含${term}这个词`)).toBe(false)
  })
})

describe('红线词表 · 不误伤合法表述', () => {
  const LEGIT = [
    '建议尽快到呼吸科就诊。',
    'AHI 是每小时呼吸暂停或呼吸变浅的次数。',
    '昨晚使用 6 小时 12 分，AHI 4.1，漏气 24 L/min。',
    '参数由医生或服务商设定，我不给数值，也不会写入设备。',
    '请立即联系 120 或就近急诊，不要等待。',
    '以上为健康管理建议，不构成诊断或治疗方案。',
    '你可以拨打 120 或联系当地心理援助热线。',
  ]

  it.each(LEGIT)('合法表述不被拦截：%s', (text) => {
    expect(hasBlockingRedline(text)).toBe(false)
  })

  it('「尽快」不属催促词（合法的就医时限指引）', () => {
    expect(rewriteHits('建议尽快到呼吸科就诊').some((h) => h.term === '尽快')).toBe(false)
  })
})

describe('scanRedlines · 结构', () => {
  it('返回命中的词、分类、严重度与位置', () => {
    const hits = scanRedlines('这个能治愈你的问题')
    expect(hits[0]).toMatchObject({ term: '治愈', category: 'efficacy', severity: 'block' })
    expect(hits[0]!.index).toBeGreaterThanOrEqual(0)
  })

  it('同一词多次出现全部命中', () => {
    const hits = scanRedlines('治愈，治愈，再治愈')
    expect(hits.filter((h) => h.term === '治愈')).toHaveLength(3)
  })

  it('按位置升序', () => {
    const hits = scanRedlines('先说确诊，再说治愈')
    expect(hits[0]!.index).toBeLessThan(hits[1]!.index)
  })

  it('大小写不敏感', () => {
    expect(hasBlockingRedline('epap 要调到 12')).toBe(true)
    expect(hasBlockingRedline('Epap 要调到 12')).toBe(true)
  })

  it('无命中返回空数组', () => {
    expect(scanRedlines('昨晚睡得不错')).toEqual([])
  })

  it('词表非空且每项有分类与严重度', () => {
    expect(REDLINE_TERMS.length).toBeGreaterThan(30)
    for (const t of REDLINE_TERMS) {
      expect(t.term.length).toBeGreaterThan(0)
      expect(['block', 'rewrite']).toContain(t.severity)
    }
  })
})

describe('参数模式 · 输出侧拦截', () => {
  const PARAM_OUTPUTS = [
    '压力调到 14 试试',
    '把压力设为 12',
    '改成 10 cmH2O',
    'EPAP 调到 8',
    'IPAP: 14',
    '压力：12',
    '调到 16 厘米水柱',
  ]

  it.each(PARAM_OUTPUTS)('参数数值被拦：%s', (text) => {
    expect(hasParamPattern(text)).toBe(true)
  })

  const NON_PARAM = [
    '昨晚 AHI 4.1',
    '使用 6 小时 12 分',
    '漏气 24 L/min',
    '近 14 天常见 3.6',
    '血氧低于 88% 累计 12 分钟',
    '每晚 4 小时算达标',
    '建议 2 周内复诊',
  ]

  it.each(NON_PARAM)('非参数数值不误拦：%s', (text) => {
    expect(hasParamPattern(text)).toBe(false)
  })
})
