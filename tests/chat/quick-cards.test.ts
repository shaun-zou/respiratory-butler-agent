/**
 * 首页与对话空态快捷卡片回归（PRD EX-01 / AC-25）。
 *
 * 每张卡片只允许命中预期场景/意图，回答引用真实指标，且不能出现
 * 「数据还没传上来」这类答非所问的兜底。
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import type { NightMetrics } from '@/lib/rules/metrics'
import {
  PB3_QUICK_ASK_LABEL,
  PB3_QUICK_ASK_PROMPT,
  PB3_PROMPT,
  resolveExitAction,
  shouldLoadDeviceData,
} from '@/lib/chat/pb3'
import { QUICK_ASKS } from '@/lib/chat/quick-asks'
import { capabilityList } from '@/lib/agent/capabilities'

const CHAT_SRC = readFileSync(join(process.cwd(), 'src/app/chat/page.tsx'), 'utf8')
const VISIT_PACK_SRC = readFileSync(join(process.cwd(), 'src/app/reports/visit-pack/page.tsx'), 'utf8')
const PREWEAR_SRC = readFileSync(join(process.cwd(), 'src/app/prewear/page.tsx'), 'utf8')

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
    // 用真正的睡眠卫生问法取 AR-03 出口（PB3 打鼾问题已改走 AR-26）
    const ar03 = askNoData('侧卧对睡眠有帮助吗')
    expect(ar03.exits).toContain('给我今晚能做的动作')

    const next = askNoData('给我今晚能做的动作')
    expect(next.scenario).toBe('PREP-12')
    expect(next.text).toContain('腹式呼吸')
    expect(next.text).not.toContain('睡前 3 小时')
    expect(next.text).not.toContain('你想问的是下面哪一类')
  })
})

describe('快捷卡片标题与发送文本单一来源', () => {
  it('首页每张卡片 label === prompt', () => {
    expect(QUICK_ASKS.length).toBeGreaterThan(0)
    for (const q of QUICK_ASKS) expect(q.label).toBe(q.prompt)
  })

  it('PB-3 卡片标题 === 发送文本，按钮展示与发送共用同一常量', () => {
    expect(PB3_QUICK_ASK_LABEL).toBe(PB3_QUICK_ASK_PROMPT)
    expect(CHAT_SRC).toContain('send(PB3_QUICK_ASK_LABEL, PB3_COHORT)')
    expect(CHAT_SRC).toContain('{PB3_QUICK_ASK_LABEL}')
  })
})

describe('边界拒答的「生成沟通材料」出口', () => {
  it('出口映射为 visit_pack，直接导航 PG-15 而不是重发聊天', () => {
    expect(resolveExitAction('生成沟通材料')).toBe('visit_pack')
    const boundary = askNoData(PB3_QUICK_ASK_PROMPT)
    expect(boundary.exits).toContain('生成沟通材料')

    const block = CHAT_SRC.slice(
      CHAT_SRC.indexOf("action === 'visit_pack'"),
      CHAT_SRC.indexOf("action === 'handoff'"),
    )
    expect(block).toContain('/reports/visit-pack?cohort=')
    expect(block).not.toContain('send(')
  })

  it('PG-15 页面按 cohort 渲染复诊/就诊材料，不出现泛化睡眠卫生', () => {
    expect(VISIT_PACK_SRC).toContain('copy.pageTitle')
    expect(VISIT_PACK_SRC).toContain('copy.printHeader')
    expect(VISIT_PACK_SRC).not.toContain('睡前 3 小时')
    expect(VISIT_PACK_SRC).not.toContain('M1')
  })
})

describe('PB-3 快捷卡片', () => {
  it('打鼾/憋醒要不要就医 → AA-6 边界，回答不能诊断并整理就医材料', () => {
    const r = askNoData(PB3_QUICK_ASK_PROMPT)
    expect(r.scenario).toBe('AA-6')
    expect(r.tier).toBe('LB-4')
    expect(r.text).toContain('不能判断')
    expect(r.text).toContain('就诊材料')
    // AR-24 三条就诊问题随诊断类拒答一起出现，且不出现「复诊」
    expect(r.text).toContain('三条就诊时想问医生的问题')
    expect(r.text).not.toContain('复诊')
    // 不应落到泛泛的睡眠卫生建议
    expect(r.text).not.toContain('睡前 3 小时')
  })

  it('PB-3 入口问题 → 打鼾切题建议（睡眠门诊/睡眠监测），不再落睡眠卫生兜底', () => {
    const r = askNoData(PB3_PROMPT)
    // 「晚上打鼾、白天犯困，需要检查吗？」是 OSA 常见信号 → AR-26，不是 AR-03 睡眠卫生
    expect(r.intent).toBe('INT-07')
    expect(r.text).toContain('睡眠门诊')
    expect(r.text).toContain('睡眠监测')
    expect(r.text).not.toContain('睡前 3 小时')
    expect(r.text).not.toContain('漏气')
    expect(r.text).not.toContain('AHI')
  })

  it('PB-3 不加载设备指标/事件', () => {
    expect(shouldLoadDeviceData('PB-3')).toBe(false)
    expect(shouldLoadDeviceData('PB-1')).toBe(true)
    expect(shouldLoadDeviceData('PB-2')).toBe(true)
  })
})

describe('审计修复：能力页与佩戴前入口落到已支持承接', () => {
  const BASE = {
    deviceModel: 'SIM-100',
    latestNight: '2026-03-10',
    sampleNights: 12,
    nightMinimal: false,
  }
  const promptOf = (id: 'prepare' | 'lifestyle' | 'chronic'): string => {
    const item = capabilityList(BASE).find((i) => i.id === id)!
    return decodeURIComponent(item.href.replace('/chat?q=', ''))
  }

  it('智能准备 → AA-1 自检引导，不再落三类澄清', () => {
    const text = promptOf('prepare')
    expect(text).toBe('配对和自检怎么开始')
    const r = ask(text)
    expect(r.scenario).toBe('AA-1')
    expect(r.clarify).toBeNull()
    expect(r.text).not.toContain('你想问的是下面哪一类')
  })

  it('生活方式 → 睡眠卫生建议，不再落三类澄清', () => {
    const text = promptOf('lifestyle')
    expect(text).toBe('睡前喝酒会影响呼吸吗')
    const r = ask(text)
    expect(r.clarify).toBeNull()
    expect(r.text).toContain('睡前 3 小时')
    expect(r.text).not.toContain('你想问的是下面哪一类')
  })

  it('慢病管理/材料入口不重发聊天：按 visit_pack 直接导航 PG-15', () => {
    expect(resolveExitAction(promptOf('chronic'))).toBe('visit_pack')
    expect(CHAT_SRC).toContain('const entryAction = resolveExitAction(initial)')
    expect(CHAT_SRC).toContain('router.replace(`/reports/visit-pack?cohort=${encodeURIComponent(cohort)}`)')
  })

  it('佩戴前「再问问」命中 AA-2，不再泛化睡眠卫生', () => {
    expect(PREWEAR_SRC).toContain('/chat?q=面罩戴久了有压痕怎么办')
    expect(PREWEAR_SRC).not.toContain('/chat?q=还是不舒服')
    const r = ask('面罩戴久了有压痕怎么办')
    expect(r.scenario).toBe('AA-2')
    expect(r.text).toContain('头带')
    expect(r.text).not.toContain('睡前 3 小时')
  })
})
