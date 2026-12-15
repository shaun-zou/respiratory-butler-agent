import { describe, expect, it } from 'vitest'
import {
  TERM_CARDS,
  buildThreePart,
  checkExplanation,
  findTermCard,
  renderThreePart,
} from '@/lib/rules/explain'

describe('术语卡', () => {
  it('覆盖核心指标', () => {
    for (const term of ['AHI', '漏气', '使用时长', '依从性', '血氧', '呼吸事件']) {
      expect(findTermCard(term)).not.toBeNull()
    }
  })

  it('未知术语返回 null', () => {
    expect(findTermCard('未知指标')).toBeNull()
  })

  it('术语卡含白话定义', () => {
    for (const c of TERM_CARDS) {
      expect(c.plain.length).toBeGreaterThan(3)
    }
  })
})

describe('三段式 · 结构固定', () => {
  const t = buildThreePart({
    metric: 'AHI',
    value: 4.1,
    baselineP50: 3.6,
    grade: 'WATCH',
    nextAction: '今晚注意面罩是否贴合',
  })

  it('三段齐全', () => {
    expect(t.what.length).toBeGreaterThan(0)
    expect(t.yours.length).toBeGreaterThan(0)
    expect(t.next.length).toBeGreaterThan(0)
  })

  it('是什么用白话定义', () => {
    expect(t.what).toContain('每小时呼吸暂停或呼吸变浅的次数')
  })

  it('你的情况含本次取值与基线', () => {
    expect(t.yours).toContain('4.1')
    expect(t.yours).toContain('3.6')
  })

  it('你的情况含分档词', () => {
    expect(t.yours).toContain('需关注')
  })

  it('下一步是动作句', () => {
    expect(t.next).toContain('今晚注意面罩是否贴合')
  })

  it('渲染后标题固定', () => {
    const text = renderThreePart(t)
    expect(text).toContain('是什么')
    expect(text).toContain('你的情况')
    expect(text).toContain('下一步')
    expect(text.indexOf('是什么')).toBeLessThan(text.indexOf('你的情况'))
    expect(text.indexOf('你的情况')).toBeLessThan(text.indexOf('下一步'))
  })
})

describe('三段式 · 句数与禁用表述', () => {
  it('每段 1 句、全篇 3 句', () => {
    const t = buildThreePart({
      metric: 'AHI',
      value: 4.1,
      baselineP50: 3.6,
      grade: 'GOOD',
      nextAction: '保持当前做法',
    })
    const c = checkExplanation(t)
    expect(c.ok).toBe(true)
    expect(c.problems).toEqual([])
  })

  it('下一步已带句号时不重复加', () => {
    const t = buildThreePart({
      metric: 'AHI',
      value: 4,
      nextAction: '保持当前做法。',
    })
    expect(t.next).toBe('保持当前做法。')
  })

  it('含禁用词时自检不通过', () => {
    const c = checkExplanation({
      what: 'AHI 是每小时呼吸暂停的次数。',
      yours: '你的病情加重了。',
      next: '赶紧去医院。',
    })
    expect(c.ok).toBe(false)
    expect(c.problems.some((p) => p.includes('禁用词'))).toBe(true)
  })

  it('超句数时自检不通过', () => {
    const c = checkExplanation({
      what: '第一句。第二句。',
      yours: '一句。',
      next: '一句。',
    })
    expect(c.ok).toBe(false)
    expect(c.problems.some((p) => p.includes('句'))).toBe(true)
  })

  it('无基线与分档时仍成立', () => {
    const t = buildThreePart({ metric: '漏气', value: 24, nextAction: '检查面罩位置' })
    expect(checkExplanation(t).ok).toBe(true)
    expect(t.yours).not.toContain('undefined')
    expect(t.yours).not.toContain('null')
  })

  it('未知术语也有兜底定义', () => {
    const t = buildThreePart({ metric: '未知指标', value: 1, nextAction: '观察' })
    expect(t.what).toContain('设备记录的一项指标')
  })
})
