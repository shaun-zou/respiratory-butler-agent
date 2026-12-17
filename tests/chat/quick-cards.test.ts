/**
 * 首页与对话空态快捷卡片回归（PRD EX-01 / AC-25）。
 *
 * 每张卡片只允许命中预期场景/意图，回答引用真实指标，且不能出现
 * 「数据还没传上来」这类答非所问的兜底。
 */

import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import type { NightMetrics } from '@/lib/rules/metrics'
import {
  PB3_QUICK_ASK_LABEL,
  PB3_QUICK_ASK_PROMPT,
  PB3_PROMPT,
  shouldLoadDeviceData,
} from '@/lib/chat/pb3'

const AT = new Date(2026, 2, 11, 10, 0, 0)

function night(date: string, ahi = 4.1): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 432,
    adherenceOk: true,
    ahi,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 7.1,
    segmentCount: 3,
    quality: 'A',
    isBackfilled: false,
  }
}

function data(): ChatData {
  const nights = [4, 5, 6, 7, 8, 9, 10, 11].map((d) => night(`2026-03-${String(d).padStart(2, '0')}`))
  const latest = nights.at(-1)!
  return {
    nightDate: latest.nightDate,
    metrics: latest,
    nights,
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    sampleNights: nights.length,
  }
}

function ask(text: string) {
  return runChatTurn({ text, data: data(), at: AT, session: emptyChatSession() })
}

/** PB-3 无设备：路由不注入设备数据 */
function askNoData(text: string) {
  return runChatTurn({ text, data: null, at: AT, session: emptyChatSession() })
}

describe('首页快捷卡片', () => {
  it('昨晚漏气为什么高 → AA-2，回答讲面罩/漏气，不落数据兜底', () => {
    const r = ask('昨晚漏气为什么高')
    expect(r.intent).toBe('INT-02')
    expect(r.scenario).toBe('AA-2')
    expect(r.degraded ?? null).toBeNull()
    expect(r.text).toContain('漏气')
    expect(r.text).toContain('面罩')
    expect(r.text).not.toContain('数据还没传上来')
  })

  it('这周 AHI 趋势怎么样 → AA-5，回答引用 7 夜统计与 AHI', () => {
    const r = ask('这周 AHI 趋势怎么样')
    expect(r.intent).toBe('INT-02')
    expect(r.scenario).toBe('AA-5')
    expect(r.degraded ?? null).toBeNull()
    expect(r.text).toContain('统计区间')
    expect(r.text).toContain('AHI')
    expect(r.text).not.toContain('数据还没传上来')
  })

  it('这周趋势怎么样 → AA-5，回答给出周统计而不是澄清', () => {
    const r = ask('这周趋势怎么样')
    expect(r.intent).toBe('INT-02')
    expect(r.scenario).toBe('AA-5')
    expect(r.degraded ?? null).toBeNull()
    expect(r.text).toContain('统计区间')
    expect(r.text).not.toContain('数据还没传上来')
  })
})

describe('AR-03 出口', () => {
  it('点击「给我今晚能做的动作」→ PREP-12 放松引导，不再泛化睡眠卫生', () => {
    const ar03 = askNoData(PB3_PROMPT)
    expect(ar03.exits).toContain('给我今晚能做的动作')

    const next = askNoData('给我今晚能做的动作')
    expect(next.scenario).toBe('PREP-12')
    expect(next.text).toContain('腹式呼吸')
    expect(next.text).not.toContain('睡前 3 小时')
    expect(next.text).not.toContain('你想问的是下面哪一类')
  })
})

describe('PB-3 快捷卡片', () => {
  it('打鼾/憋醒要不要就医 → AA-6 边界，回答不能诊断并整理就医材料', () => {
    expect(PB3_QUICK_ASK_LABEL).toBe('打鼾/憋醒要不要就医')
    const r = askNoData(PB3_QUICK_ASK_PROMPT)
    expect(r.scenario).toBe('AA-6')
    expect(r.tier).toBe('LB-4')
    expect(r.text).toContain('不能判断')
    expect(r.text).toContain('就诊材料')
    // 不应落到泛泛的睡眠卫生建议
    expect(r.text).not.toContain('睡前 3 小时')
  })

  it('PB-3 入口问题 → 睡眠卫生建议，不引用设备指标', () => {
    const r = askNoData(PB3_PROMPT)
    expect(r.intent).toBe('INT-03')
    expect(r.text).toContain('睡前 3 小时')
    expect(r.text).not.toContain('漏气')
    expect(r.text).not.toContain('AHI')
  })

  it('PB-3 不加载设备指标/事件', () => {
    expect(shouldLoadDeviceData('PB-3')).toBe(false)
    expect(shouldLoadDeviceData('PB-1')).toBe(true)
    expect(shouldLoadDeviceData('PB-2')).toBe(true)
  })
})
