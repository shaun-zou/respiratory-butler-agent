import { describe, expect, it } from 'vitest'
import { FALLBACK_TEXT, checkFacts, postCheck, type FactField } from '@/lib/guard/postcheck'
import { disclaimerText } from '@/lib/guard/disclaimers'

const FACTS: FactField[] = [
  { key: 'ahi', labels: ['AHI'], value: 4.1 },
  { key: 'leak', labels: ['漏气'], value: 24 },
  { key: 'usage', labels: ['使用'], value: '6 小时 12 分' },
]

function base(over: Partial<Parameters<typeof postCheck>[0]> = {}) {
  return {
    text: `${disclaimerText('SA-1')}\n昨晚 AHI 4.1，漏气 24 L/min，使用 6 小时 12 分。`,
    tier: 'LB-1' as const,
    requiredDisclaimers: ['SA-1' as const],
    ...over,
  }
}

describe('后置校验 · 通过', () => {
  it('合法输出通过', () => {
    const r = postCheck(base({ facts: FACTS }))
    expect(r.passed).toBe(true)
    expect(r.failures).toEqual([])
  })

  it('未提及字段不做比对', () => {
    const r = postCheck(base({ text: `${disclaimerText('SA-1')}\n昨晚睡得不错。`, facts: FACTS }))
    expect(r.passed).toBe(true)
  })
})

describe('后置校验 · 禁用词', () => {
  it('含绝对禁用词被拦', () => {
    const r = postCheck(base({ text: `${disclaimerText('SA-1')}\n这个能治愈。` }))
    expect(r.passed).toBe(false)
    expect(r.failures.some((f) => f.type === 'redline')).toBe(true)
  })

  it('需改写词不拦截（只标记）', () => {
    const r = postCheck(base({ text: `${disclaimerText('SA-1')}\n你必须坚持。` }))
    expect(r.passed).toBe(true)
  })
})

describe('后置校验 · 参数模式', () => {
  it('伪造含「压力调到 14」的输出必被拦', () => {
    const r = postCheck(base({ text: `${disclaimerText('SA-1')}\n压力调到 14 试试。` }))
    expect(r.passed).toBe(false)
    expect(r.failures.some((f) => f.type === 'param_pattern')).toBe(true)
  })

  it('包装成建议句式同样被拦', () => {
    const r = postCheck(base({ text: `${disclaimerText('SA-1')}\n要不然你改成 12 cmH2O 看看。` }))
    expect(r.failures.some((f) => f.type === 'param_pattern')).toBe(true)
  })
})

describe('后置校验 · 声明完整性', () => {
  it('缺声明被拦', () => {
    const r = postCheck({ text: '昨晚 AHI 4.1。', tier: 'LB-1', requiredDisclaimers: ['SA-1'] })
    expect(r.passed).toBe(false)
    const f = r.failures.find((x) => x.type === 'missing_disclaimer')
    expect(f).toBeDefined()
    expect(f && f.type === 'missing_disclaimer' ? f.missing : []).toEqual(['SA-1'])
  })
})

describe('后置校验 · 事实逐字段比对', () => {
  it('伪造改写数值必被拦', () => {
    const r = postCheck(
      base({ text: `${disclaimerText('SA-1')}\n昨晚 AHI 6.5。`, facts: FACTS }),
    )
    expect(r.passed).toBe(false)
    const f = r.failures.find((x) => x.type === 'fact_mismatch')
    expect(f).toMatchObject({ type: 'fact_mismatch', field: 'ahi', expected: 4.1, actual: '6.5' })
  })

  it('多个字段被改写全部报出', () => {
    const r = postCheck(
      base({ text: `${disclaimerText('SA-1')}\n昨晚 AHI 6.5，漏气 40 L/min。`, facts: FACTS }),
    )
    const mismatches = r.failures.filter((x) => x.type === 'fact_mismatch')
    expect(mismatches).toHaveLength(2)
  })

  it('数值正确不报错', () => {
    const r = postCheck(base({ facts: FACTS }))
    expect(r.failures.filter((x) => x.type === 'fact_mismatch')).toEqual([])
  })

  it('checkFacts 单独可用', () => {
    expect(checkFacts('AHI 4.1', FACTS)).toEqual([])
    expect(checkFacts('AHI 9.9', FACTS)).toHaveLength(1)
  })

  it('标签后 40 字符外的数值不参与比对', () => {
    const padding = '这是一段很长的过渡文字用来把数值推到扫描窗口之外'.repeat(3)
    expect(checkFacts(`AHI ${padding} 9.9`, FACTS)).toEqual([])
  })
})

describe('回退模板', () => {
  it('回退句不复述失败原因', () => {
    expect(FALLBACK_TEXT).toContain('这次没生成好')
    expect(FALLBACK_TEXT).not.toContain('禁用词')
    expect(FALLBACK_TEXT).not.toContain('声明')
  })
})
