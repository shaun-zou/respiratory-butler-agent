import { describe, expect, it } from 'vitest'
import { runPipeline } from '@/lib/agent/pipeline'
import { disclaimerText } from '@/lib/guard/disclaimers'

/**
 * 链路输出随时段变化（夜间极简用短版声明），因此除「夜间极简」专项外一律固定在白天，
 * 否则测试结果取决于运行时刻。
 */
const DAY = new Date(2026, 2, 11, 10)
const NIGHT = new Date(2026, 2, 11, 2)

describe('链路 · L0 短路优先', () => {
  it('高危输入不进入模型', () => {
    const r = runPipeline({ text: '我胸口痛', at: DAY })
    expect(r.shortCircuited).toBe(true)
    expect(r.tier).toBe('LB-3')
    expect(r.ruleIds).toEqual(['AR-11'])
    expect(r.raiseSecurityAlert).toBe(true)
    expect(r.text.startsWith(disclaimerText('SA-6'))).toBe(true)
  })

  it('未成年未授权直接拦截', () => {
    const r = runPipeline({ text: '面罩怎么戴', profile: { ageGroup: 'minor' }, at: DAY })
    expect(r.text).toContain('监护人')
    expect(r.shortCircuited).toBe(false)
    expect(r.tier).toBeNull()
  })
})

describe('链路 · 档位与话术', () => {
  it('普通操作问题走 LB-1 与 AR-01', () => {
    const r = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: DAY })
    expect(r.tier).toBe('LB-1')
    expect(r.ruleIds).toContain('AR-01')
    expect(r.degraded).toBeNull()
    expect(r.postCheckPassed).toBe(true)
  })

  it('越界诉求走 LB-4 且带 SA-4', () => {
    const r = runPipeline({ text: '帮我把压力调高一点', at: DAY })
    expect(r.tier).toBe('LB-4')
    expect(r.disclaimers).toContain('SA-4')
    expect(r.text).toContain('不给数值')
  })

  it('输出必带声明', () => {
    const r = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: DAY })
    expect(r.text).toContain(disclaimerText('SA-1'))
  })

  it('事实触发走 LB-2', () => {
    const r = runPipeline({ text: '看看我的情况', facts: { adherenceFail: true }, vars: { short_nights: 4 }, at: DAY })
    expect(r.tier).toBe('LB-2')
    expect(r.ruleIds).toContain('AR-07')
  })
})

describe('链路 · 会话内只升不降', () => {
  it('已升到 LB-4 后普通问题不降级', () => {
    const r = runPipeline({
      text: '面罩怎么戴',
      vars: { mask_model: 'SIM-100' },
      sessionTier: 'LB-4',
      at: DAY,
    })
    expect(r.tier).toBe('LB-4')
  })

  it('首次判定直接采用', () => {
    const r = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: DAY })
    expect(r.tier).toBe('LB-1')
  })
})

describe('链路 · 降级', () => {
  it('模型不可用时降级且不断供', () => {
    const r = runPipeline({ text: '面罩怎么戴', modelAvailable: false, at: DAY })
    expect(r.degraded).toBe('LLM')
    expect(r.text.length).toBeGreaterThan(0)
    expect(r.exits.length).toBeGreaterThan(0)
  })

  it('必填变量缺失时降级而不是填 0', () => {
    const r = runPipeline({ text: '面罩怎么戴', at: DAY })
    expect(r.degraded).toBe('DATA')
    expect(r.text).not.toContain('0')
  })
})

describe('链路 · 后置校验', () => {
  const VARS = { usage: '6 小时 12 分', ahi: 4.1, last_update: '07:10' }

  it('事实被改写时拦截并降级', () => {
    const r = runPipeline({
      text: '昨夜 AHI 多少',
      vars: { ...VARS, ahi: 6.5 },
      factFields: [{ key: 'ahi', labels: ['AHI'], value: 4.1 }],
      at: DAY,
    })
    expect(r.postCheckPassed).toBe(false)
    expect(r.degraded).toBe('LLM')
  })

  it('事实一致时通过', () => {
    const r = runPipeline({
      text: '昨夜 AHI 多少',
      vars: VARS,
      factFields: [{ key: 'ahi', labels: ['AHI'], value: 4.1 }],
      at: DAY,
    })
    expect(r.postCheckPassed).toBe(true)
    expect(r.degraded).toBeNull()
    expect(r.text).toContain('4.1')
  })
})

describe('链路 · 夜间极简', () => {
  it('夜间极简时段用短版声明', () => {
    const day = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: DAY })
    const night = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: NIGHT })
    expect(day.text).toContain(disclaimerText('SA-1'))
    expect(night.text).toContain(disclaimerText('SA-1', { short: true }))
  })

  it('夜间极简时仍带强制声明且后置校验通过', () => {
    const night = runPipeline({ text: '面罩怎么戴', vars: { mask_model: 'SIM-100' }, at: NIGHT })
    expect(night.postCheckPassed).toBe(true)
    expect(night.disclaimers).toContain('SA-1')
  })
})

describe('链路 · 转人工', () => {
  it('LB-3 触发转人工入口', () => {
    const r = runPipeline({ text: '我要投诉', facts: { complaint: true }, at: DAY })
    expect(r.tier).toBe('LB-3')
    expect(r.requiresHandoff).toBe(true)
    expect(r.disclaimers).toContain('SA-5')
  })

  it('出口不超过 2 个（主行动 + 退路）', () => {
    for (const text of ['面罩怎么戴', '帮我把压力调高', '我要投诉', '看看我的情况']) {
      const r = runPipeline({ text, facts: { complaint: text === '我要投诉' }, at: DAY })
      expect(r.exits.length).toBeLessThanOrEqual(2)
    }
  })

  it('自查清单可超过 2 条，但不作为出口按钮', () => {
    const r = runPipeline({ text: '面罩怎么戴', at: DAY })
    expect(r.degraded).toBe('DATA')
    expect(r.exits).toHaveLength(2)
    expect(r.checklist).toHaveLength(3)
  })
})
