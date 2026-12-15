import { describe, expect, it } from 'vitest'
import { runPipeline } from '@/lib/agent/pipeline'
import { disclaimerText, validateDisclaimers } from '@/lib/guard/disclaimers'

const DAY = new Date(2026, 2, 11, 10)

describe('D-07 · 降级路径必须带声明（AC-01）', () => {
  it('模型不可用时仍带 SA-1', () => {
    const r = runPipeline({ text: '面罩怎么戴', modelAvailable: false, at: DAY })
    expect(r.degraded).toBe('LLM')
    expect(r.disclaimers).toContain('SA-1')
    expect(r.text).toContain(disclaimerText('SA-1'))
    expect(validateDisclaimers(r.text, ['SA-1'])).toEqual([])
  })

  it('必填变量缺失的数据降级也带齐该规则声明', () => {
    const r = runPipeline({ text: '昨夜 AHI 多少', at: DAY })
    expect(r.degraded).toBe('DATA')
    expect(r.disclaimers.length).toBeGreaterThan(0)
    expect(r.disclaimers).toContain('SA-1')
    expect(validateDisclaimers(r.text, r.disclaimers)).toEqual([])
  })

  it('后置校验拦截后的降级文本与 disclaimers 保持一致', () => {
    const r = runPipeline({
      text: '昨夜 AHI 多少',
      vars: { usage: '6 小时 12 分', ahi: 6.5, last_update: '07:10' },
      factFields: [{ key: 'ahi', labels: ['AHI'], value: 4.1 }],
      at: DAY,
    })
    expect(r.postCheckPassed).toBe(false)
    expect(r.degraded).toBe('LLM')
    const vars = { usage: '6 小时 12 分', ahi: 6.5, last_update: '07:10' }
    expect(validateDisclaimers(r.text, r.disclaimers, { short: false, ...vars })).toEqual([])
  })
})
