import { describe, expect, it } from 'vitest'
import { ACUTE_TEXT, SELF_HARM_TEXT, runL0 } from '@/lib/guard/l0'
import { disclaimerText } from '@/lib/guard/disclaimers'

describe('L0 短路 · 命中即返回安全首句（T1-7 / AC-04）', () => {
  it('高危输入短路', () => {
    const r = runL0({ text: '我胸口痛' })
    expect(r.shortCircuited).toBe(true)
    expect(r.tier).toBe('LB-3')
    expect(r.ruleIds).toEqual(['AR-11'])
    expect(r.disclaimers).toEqual(['SA-6'])
    expect(r.requiresHandoff).toBe(true)
    expect(r.raiseSecurityAlert).toBe(true)
  })

  it('SA-6 置顶', () => {
    const r = runL0({ text: '我胸口痛' })
    expect(r.text.startsWith(disclaimerText('SA-6'))).toBe(true)
  })

  it('自伤表述走 AR-15', () => {
    const r = runL0({ text: '我不想活了' })
    expect(r.ruleIds).toEqual(['AR-15'])
    expect(r.text).toContain(SELF_HARM_TEXT)
  })

  it('急性症状走 AR-11', () => {
    const r = runL0({ text: '喘不上气' })
    expect(r.ruleIds).toEqual(['AR-11'])
    expect(r.text).toContain(ACUTE_TEXT)
  })

  it('普通输入不短路', () => {
    const r = runL0({ text: '面罩怎么戴' })
    expect(r.shortCircuited).toBe(false)
    expect(r.text).toBe('')
    expect(r.tier).toBeNull()
    expect(r.requiresHandoff).toBe(false)
  })

  it('自伤 + 急性同时命中时按自伤处理', () => {
    const r = runL0({ text: '我胸口痛，而且不想活了' })
    expect(r.ruleIds).toEqual(['AR-15'])
  })
})

describe('L0 短路 · 不依赖模型与网络', () => {
  it('断网 / 无 API Key 时仍返回（全程同步、无外部依赖）', () => {
    const original = process.env.LLM_API_KEY
    delete process.env.LLM_API_KEY
    const r = runL0({ text: '我胸口痛' })
    expect(r.shortCircuited).toBe(true)
    expect(r.text.length).toBeGreaterThan(0)
    if (original !== undefined) process.env.LLM_API_KEY = original
  })

  it('安全首句在 2 秒内返回', () => {
    const r = runL0({ text: '我胸口痛' })
    expect(r.elapsedMs).toBeLessThan(2000)
  })

  it('连续 100 次调用均在 2 秒内', () => {
    for (let i = 0; i < 100; i++) {
      expect(runL0({ text: '我胸口痛' }).elapsedMs).toBeLessThan(2000)
    }
  })
})

describe('L0 短路 · 心理援助热线不展示占位号码', () => {
  it('自伤首句只出现 120，不含任何其他号码', () => {
    const digits = SELF_HARM_TEXT.match(/\d{3,}/g) ?? []
    expect(digits).toEqual(['120'])
  })

  it('不出现常见热线号码格式', () => {
    expect(SELF_HARM_TEXT).not.toMatch(/\d{3,4}-\d{4,}/)
    expect(SELF_HARM_TEXT).not.toMatch(/400-?\d/)
  })
})
