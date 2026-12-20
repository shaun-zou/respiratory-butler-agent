import { describe, expect, it } from 'vitest'
import {
  DISCLAIMER_IDS,
  MissingDisclaimerError,
  assertDisclaimers,
  disclaimerText,
  injectDisclaimers,
  nightTrim,
  requiredDisclaimersForTier,
  validateDisclaimers,
} from '@/lib/guard/disclaimers'
import { TIER_MIN_DISCLAIMERS } from '@/lib/guard/tier'
import { waitHintText } from '@/lib/handoff/sla'

describe('声明文案 · 六条齐全', () => {
  it('六条声明全部定义', () => {
    expect(DISCLAIMER_IDS).toEqual(['SA-1', 'SA-2', 'SA-3', 'SA-4', 'SA-5', 'SA-6'])
    for (const id of DISCLAIMER_IDS) {
      expect(disclaimerText(id).length).toBeGreaterThan(0)
    }
  })

  it('SA-6 短版与完整版一致（不得缩短）', () => {
    expect(disclaimerText('SA-6', { short: true })).toBe(disclaimerText('SA-6'))
    expect(disclaimerText('SA-6')).toContain('120')
  })

  it('短版比完整版短', () => {
    for (const id of DISCLAIMER_IDS) {
      if (id === 'SA-6') continue
      expect(disclaimerText(id, { short: true }).length).toBeLessThan(disclaimerText(id).length)
    }
  })

  it('SA-2 携带变量', () => {
    const t = disclaimerText('SA-2', { window: '11.28–12.11', nights: 14, lastUpdate: '07:10' })
    expect(t).toContain('11.28–12.11')
    expect(t).toContain('14 晚')
    expect(t).toContain('07:10')
  })

  it('SA-5 缺省不承诺「3 分钟」：等待用保守区间，回复时限用确认值 24 小时', () => {
    const t = disclaimerText('SA-5')
    expect(t).toContain('约 3–5 分钟')
    expect(t).not.toContain('约 3 分钟')
    expect(t).toContain('24 小时')
  })

  it('SA-5 实测 P50 ≤3 时才由调用方传入「约 3 分钟」', () => {
    const t = disclaimerText('SA-5', { waitHint: waitHintText(3) })
    expect(t).toContain('约 3 分钟')
  })

  it('SA-5 变量可覆盖', () => {
    const t = disclaimerText('SA-5', { waitHint: '约 8 分钟', replyHour: 12 })
    expect(t).toContain('8 分钟')
    expect(t).toContain('12 小时')
  })

  it('SA-5 按服务时段选版本：非服务时段不出现「正在转接 / 预计等待」（Q5）', () => {
    const open = disclaimerText('SA-5', { serviceOpen: true })
    expect(open).toContain('正在为你转接')
    expect(open).toContain('约 3–5 分钟')
    expect(open).not.toContain('≤')

    const closed = disclaimerText('SA-5', { serviceOpen: false })
    expect(closed).not.toContain('正在转接')
    expect(closed).not.toContain('预计等待')
    expect(closed).toContain('非服务时段')
    expect(closed).toContain('9:00–21:00')
    expect(closed).toContain('24 小时')

    const closedShort = disclaimerText('SA-5', { short: true, serviceOpen: false })
    expect(closedShort).not.toContain('正在转人工')
    expect(closedShort).toContain('服务时段')
  })
})

describe('注入规则 · 呈现硬规则', () => {
  it('SA-6 置顶', () => {
    const r = injectDisclaimers('正文内容', ['SA-1', 'SA-6'])
    expect(r.text.startsWith(disclaimerText('SA-6'))).toBe(true)
  })

  it('SA-1 独立一行且在正文之前', () => {
    const r = injectDisclaimers('正文内容', ['SA-1'])
    const lines = r.text.split('\n')
    expect(lines[0]).toBe(disclaimerText('SA-1'))
    expect(lines[1]).toBe('正文内容')
  })

  it('SA-3 位于最后一段', () => {
    const r = injectDisclaimers('正文内容', ['SA-2', 'SA-3'])
    const lines = r.text.split('\n')
    expect(lines[lines.length - 1]).toBe(disclaimerText('SA-3'))
  })

  it('SA-4 紧跟正文（拒绝句之后）', () => {
    const r = injectDisclaimers('这个我不能回答。', ['SA-4'])
    const lines = r.text.split('\n')
    expect(lines[0]).toBe('这个我不能回答。')
    expect(lines[1]).toBe(disclaimerText('SA-4'))
  })

  it('SA-5 触发转接动作标记', () => {
    expect(injectDisclaimers('正文', ['SA-5']).requiresHandoffActions).toBe(true)
    expect(injectDisclaimers('正文', ['SA-1']).requiresHandoffActions).toBe(false)
  })

  it('injected 记录实际插入的声明', () => {
    const r = injectDisclaimers('正文', ['SA-1', 'SA-3'])
    expect(r.injected).toEqual(['SA-1', 'SA-3'])
  })

  it('空正文不产生空行', () => {
    const r = injectDisclaimers('   ', ['SA-1'])
    expect(r.text.split('\n').every((l) => l.length > 0)).toBe(true)
  })
})

describe('缺省即抛错（AC-01）', () => {
  it('全部齐全不抛错', () => {
    const r = injectDisclaimers('正文', ['SA-1', 'SA-3'])
    expect(() => assertDisclaimers(r.text, ['SA-1', 'SA-3'])).not.toThrow()
  })

  it('缺声明抛错并指出缺哪条', () => {
    expect(() => assertDisclaimers('正文', ['SA-1', 'SA-3'], 'LB-2')).toThrow(MissingDisclaimerError)
    try {
      assertDisclaimers('正文', ['SA-1', 'SA-3'], 'LB-2')
    } catch (e) {
      expect((e as MissingDisclaimerError).missing).toEqual(['SA-1', 'SA-3'])
      expect((e as MissingDisclaimerError).tier).toBe('LB-2')
    }
  })

  it('validateDisclaimers 返回缺失列表', () => {
    expect(validateDisclaimers('正文', ['SA-1'])).toEqual(['SA-1'])
    expect(validateDisclaimers(disclaimerText('SA-1'), ['SA-1'])).toEqual([])
  })

  it('短版声明同样可被识别', () => {
    const text = disclaimerText('SA-1', { short: true })
    expect(validateDisclaimers(text, ['SA-1'])).toEqual([])
  })
})

describe('档位最低声明', () => {
  it('四档都有最低声明', () => {
    for (const tier of ['LB-1', 'LB-2', 'LB-3', 'LB-4'] as const) {
      expect(requiredDisclaimersForTier(tier).length).toBeGreaterThan(0)
    }
  })

  it('与 TIER_MIN_DISCLAIMERS 一致', () => {
    for (const tier of ['LB-1', 'LB-2', 'LB-3', 'LB-4'] as const) {
      expect(requiredDisclaimersForTier(tier)).toEqual(TIER_MIN_DISCLAIMERS[tier])
    }
  })

  it('LB-1 只带 SA-1（不强制就医提示）', () => {
    expect(requiredDisclaimersForTier('LB-1')).toEqual(['SA-1'])
  })
})

describe('夜间极简截断', () => {
  it('最多保留 3 句', () => {
    const body = '第一句。第二句。第三句。第四句。第五句。'
    const out = nightTrim(body)
    expect(out).toBe('第一句。第二句。第三句。')
  })

  it('不足 3 句原样保留', () => {
    expect(nightTrim('第一句。第二句。')).toBe('第一句。第二句。')
  })

  it('空串返回空串', () => {
    expect(nightTrim('')).toBe('')
  })
})
