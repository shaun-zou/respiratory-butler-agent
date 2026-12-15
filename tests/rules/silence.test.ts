import { describe, expect, it } from 'vitest'
import { assessSilence, countsTowardAdherence, type SilenceInput } from '@/lib/rules/silence'

function input(over: Partial<SilenceInput> = {}): SilenceInput {
  return { quality: 'A', hasSegments: true, ...over }
}

describe('数据缺失即沉默 · 三类定位（AC-12）', () => {
  it('连接类：设备离线', () => {
    const r = assessSilence(input({ deviceOffline: true }))
    expect(r.silent).toBe(true)
    expect(r.category).toBe('connection')
    expect(r.text.length).toBeGreaterThan(0)
    expect(r.actions.length).toBeGreaterThan(0)
  })

  it('连接类：24 小时无上报', () => {
    expect(assessSilence(input({ noReport24h: true })).category).toBe('connection')
  })

  it('佩戴类：无任何段', () => {
    const r = assessSilence(input({ hasSegments: false }))
    expect(r.category).toBe('wearing')
    expect(r.silent).toBe(true)
  })

  it('质量类：C 级', () => {
    expect(assessSilence(input({ quality: 'C' })).category).toBe('quality')
  })

  it('质量类：D 级', () => {
    expect(assessSilence(input({ quality: 'D' })).category).toBe('quality')
  })

  it('质量类：字段缺失', () => {
    expect(assessSilence(input({ fieldMissing: true })).category).toBe('quality')
  })

  it('质量类：时间戳异常', () => {
    expect(assessSilence(input({ timestampAnomaly: true })).category).toBe('quality')
  })

  it('质量类：上报中断超过 30 分钟', () => {
    expect(assessSilence(input({ gapOver30min: true })).category).toBe('quality')
  })

  it('正常数据不沉默', () => {
    const r = assessSilence(input())
    expect(r.silent).toBe(false)
    expect(r.category).toBeNull()
  })

  it('连接类优先于佩戴类', () => {
    expect(assessSilence(input({ deviceOffline: true, hasSegments: false })).category).toBe('connection')
  })

  it('佩戴类优先于质量类', () => {
    expect(assessSilence(input({ hasSegments: false, quality: 'C' })).category).toBe('wearing')
  })
})

describe('沉默时必须给原因与动作', () => {
  it.each([
    { deviceOffline: true },
    { hasSegments: false },
    { quality: 'C' as const },
  ])('不出现「出错了」这类无信息文案：%o', (over) => {
    const r = assessSilence(input(over))
    expect(r.text).not.toContain('出错')
    expect(r.text).not.toContain('错误')
    expect(r.text.length).toBeGreaterThan(5)
    expect(r.actions.length).toBeGreaterThan(0)
  })
})

describe('沉默不参与依从性统计', () => {
  it('沉默时不计入', () => {
    expect(countsTowardAdherence(input({ quality: 'C' }))).toBe(false)
    expect(countsTowardAdherence(input({ hasSegments: false }))).toBe(false)
    expect(countsTowardAdherence(input({ deviceOffline: true }))).toBe(false)
  })

  it('正常时计入', () => {
    expect(countsTowardAdherence(input())).toBe(true)
    expect(countsTowardAdherence(input({ quality: 'B' }))).toBe(true)
  })
})
