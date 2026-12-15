import { describe, expect, it } from 'vitest'
import {
  MAX_RECENT_MESSAGES,
  MAX_RECENT_NIGHTS,
  buildHandoffContext,
  type HandoffInput,
} from '@/lib/handoff/context'

function input(over: Partial<HandoffInput> = {}): HandoffInput {
  return {
    sessionId: 's-1',
    trigger: 'rule',
    topic: '漏气',
    messages: [
      { role: 'user', content: '昨晚漏气为什么高', at: new Date('2026-03-11T08:00:00Z') },
      { role: 'assistant', content: '漏气 24 L/min', at: new Date('2026-03-11T08:00:05Z') },
    ],
    nights: [
      { nightDate: '2026-03-10', usageMinutes: 372, ahi: 4.1, leakP95: 24, quality: 'A' },
      { nightDate: '2026-03-09', usageMinutes: 400, ahi: 3.8, leakP95: 20, quality: 'A' },
    ],
    device: { model: 'SIM-100', firmware: '1.4.2' },
    tier: 'LB-2',
    hitRuleIds: ['AR-07'],
    disclaimerIds: ['SA-3'],
    aiActions: ['已给漏气自查三步'],
    userRejections: [],
    ...over,
  }
}

describe('交接内容 · 必带字段', () => {
  const ctx = buildHandoffContext(input())

  it('携带近 5 轮对话', () => {
    expect(ctx.recentMessages).toHaveLength(2)
  })

  it('携带近 7 夜关键指标', () => {
    expect(ctx.recentNights).toHaveLength(2)
  })

  it('携带设备型号与固件', () => {
    expect(ctx.device).toEqual({ model: 'SIM-100', firmware: '1.4.2' })
  })

  it('携带档位与命中规则', () => {
    expect(ctx.tier).toBe('LB-2')
    expect(ctx.hitRuleIds).toEqual(['AR-07'])
  })

  it('携带 AI 已做动作', () => {
    expect(ctx.aiActions).toEqual(['已给漏气自查三步'])
  })

  it('携带触发原因与议题', () => {
    expect(ctx.trigger).toBe('rule')
    expect(ctx.topic).toBe('漏气')
  })

  it('生成人工可读摘要', () => {
    expect(ctx.readable).toContain('LB-2')
    expect(ctx.readable).toContain('AR-07')
    expect(ctx.readable).toContain('SIM-100')
  })
})

describe('交接内容 · 裁剪', () => {
  it('对话超过 10 条只保留最近 10 条', () => {
    const messages = Array.from({ length: 15 }, (_, i) => ({
      role: 'user' as const,
      content: `第 ${i} 条`,
      at: new Date(Date.UTC(2026, 2, 11, 8, i)),
    }))
    const ctx = buildHandoffContext(input({ messages }))
    expect(ctx.recentMessages).toHaveLength(MAX_RECENT_MESSAGES)
    expect(ctx.recentMessages[0]!.content).toBe('第 5 条')
  })

  it('夜数超过 7 只保留最近 7 夜', () => {
    const nights = Array.from({ length: 10 }, (_, i) => ({
      nightDate: `2026-03-${String(10 - i + 10).padStart(2, '0')}`,
      usageMinutes: 360,
      ahi: 4,
      leakP95: 20,
      quality: 'A',
    }))
    const ctx = buildHandoffContext(input({ nights }))
    expect(ctx.recentNights).toHaveLength(MAX_RECENT_NIGHTS)
  })

  it('对话按时间升序', () => {
    const ctx = buildHandoffContext(
      input({
        messages: [
          { role: 'user', content: '后', at: new Date('2026-03-11T09:00:00Z') },
          { role: 'user', content: '前', at: new Date('2026-03-11T08:00:00Z') },
        ],
      }),
    )
    expect(ctx.recentMessages[0]!.content).toBe('前')
  })
})

describe('交接内容 · 最小化', () => {
  it('无有效数据时标注而不是填 0', () => {
    const ctx = buildHandoffContext(
      input({ nights: [{ nightDate: '2026-03-10', usageMinutes: 0, ahi: null, leakP95: null, quality: 'D' }] }),
    )
    expect(ctx.readable).toContain('无有效数据')
    expect(ctx.readable).not.toContain('AHI 0')
  })

  it('不含原始音频与未授权第三方数据', () => {
    const ctx = buildHandoffContext(input({ unauthorizedTags: ['可穿戴血压'] }))
    expect(ctx.sanitized).toBe(true)
    expect(JSON.stringify(ctx)).not.toContain('可穿戴血压')
  })

  it('不含其他家庭成员档案字段', () => {
    const ctx = buildHandoffContext(input())
    expect(Object.keys(ctx)).not.toContain('familyMembers')
    expect(Object.keys(ctx)).not.toContain('otherProfiles')
  })
})

describe('交接内容 · 情绪标记', () => {
  it('缺省为 false', () => {
    expect(buildHandoffContext(input()).emotionalFlag).toBe(false)
  })

  it('可携带情绪标记', () => {
    expect(buildHandoffContext(input({ emotionalFlag: true })).emotionalFlag).toBe(true)
  })
})

describe('交接内容 · 无设备与无动作', () => {
  it('无设备时摘要写「无」', () => {
    expect(buildHandoffContext(input({ device: null })).readable).toContain('设备：无')
  })

  it('无 AI 动作时标注', () => {
    expect(buildHandoffContext(input({ aiActions: [] })).readable).toContain('AI 未做动作')
  })

  it('无夜数据时标注', () => {
    expect(buildHandoffContext(input({ nights: [] })).readable).toContain('近 7 夜无有效数据')
  })
})
