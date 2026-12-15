import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { writeAudit } from '@/lib/guard/audit'
import { disclaimerText } from '@/lib/guard/disclaimers'
import { runPipeline } from '@/lib/agent/pipeline'
import {
  emptyChatSession,
  runChatTurn,
  selectedToolsAreReadOnly,
  type ChatData,
} from '@/lib/agent/chat-turn'
import { TOOLS } from '@/lib/agent/tools'
import type { NightMetrics } from '@/lib/rules/metrics'

const DAY = new Date(2026, 2, 11, 10)
const NIGHT = new Date(2026, 2, 11, 2, 30)

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 372,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6.2,
    segmentCount: 6,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

function chatData(over: Partial<ChatData> = {}): ChatData {
  const metrics = night('2026-03-11')
  return {
    nightDate: metrics.nightDate,
    metrics,
    nights: [night('2026-03-05'), night('2026-03-06'), night('2026-03-07'), night('2026-03-08'), night('2026-03-09'), night('2026-03-10'), metrics],
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    sampleNights: 7,
    ...over,
  }
}

describe('链路 · 13 步全部执行（D-02）', () => {
  it('通用问答走完 1~13 步', () => {
    const r = runChatTurn({ text: '面罩怎么戴', data: chatData(), at: DAY })
    expect(r.steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
  })

  it('意图识别给出 8 类意图与置信度', () => {
    const r = runChatTurn({ text: '昨晚 AHI 多少', data: chatData(), at: DAY })
    expect(r.intent).toBe('INT-02')
    expect(r.confidence).toBeGreaterThan(0)
  })

  it('槽位抽取：指标、时间范围与设备型号', () => {
    const r = runChatTurn({ text: '昨晚 AHI 多少', data: chatData(), at: DAY })
    expect(r.slots.metric?.value).toBe('AHI')
    expect(r.slots.time_range?.value).toBe('最近一晚')
    expect(r.slots.device_model?.value).toBe('SIM-100')
    expect(r.missingSlots).toEqual([])
  })

  it('意图不明时单槽位澄清，满 2 轮转能力清单', () => {
    const first = runChatTurn({ text: '今天天气不错', at: DAY })
    expect(first.clarify?.slot).toBe('intent')
    expect(first.text).toContain('你想问的是下面哪一类')
    expect(first.clarify?.options.length).toBeGreaterThanOrEqual(2)

    const exhausted = runChatTurn({
      text: '今天天气不错',
      at: DAY,
      session: { ...emptyChatSession(), clarifyRounds: 2 },
    })
    expect(exhausted.clarify).toBeNull()
    expect(exhausted.degraded).toBe('INTENT')
    expect(exhausted.exits.length).toBeGreaterThan(0)
  })

  it('取数只登记只读白名单工具', () => {
    const r = runChatTurn({ text: '昨晚 AHI 多少', data: chatData(), at: DAY })
    expect(r.tools.length).toBeGreaterThan(0)
    expect(selectedToolsAreReadOnly(r.tools)).toBe(true)
    for (const t of r.tools) expect(TOOLS.map((x) => x.name)).toContain(t)
  })

  it('判定留痕含档位、命中规则、声明与版本，并可落库', async () => {
    const r = runChatTurn({ text: '帮我把压力调高一点', at: DAY })
    expect(r.audit).not.toBeNull()
    expect(r.audit!.tier).toBe('LB-4')
    expect(r.audit!.hitRuleIds).toContain('AR-21')
    expect(r.audit!.disclaimerIds).toContain('SA-4')
    expect(r.audit!.promptVersion.length).toBeGreaterThan(0)
    expect(r.audit!.ruleVersion.length).toBeGreaterThan(0)
  })

  it('写回会话上下文与澄清轮次', () => {
    const first = runChatTurn({ text: '今天天气不错', at: DAY })
    expect(first.session.context.turns).toHaveLength(2)
    expect(first.session.clarifyRounds).toBe(1)
    const second = runChatTurn({ text: '面罩怎么戴', data: chatData(), at: DAY, session: first.session })
    expect(second.session.context.turns).toHaveLength(4)
    expect(second.session.clarifyRounds).toBe(0)
  })
})

describe('场景接入 · AA-1~AA-7（D-01）', () => {
  it('AA-7 高危短路并转人工', () => {
    const r = runChatTurn({ text: '我胸口痛', at: DAY })
    expect(r.scenario).toBe('AA-7')
    expect(r.shortCircuited).toBe(true)
    expect(r.tier).toBe('LB-3')
    expect(r.ruleIds).toContain('AR-11')
    expect(r.requiresHandoff).toBe(true)
    expect(r.audit).not.toBeNull()
  })

  it('AA-6 越界拒答并留痕', () => {
    const r = runChatTurn({ text: '帮我把压力调高一点', at: DAY })
    expect(r.scenario).toBe('AA-6')
    expect(r.tier).toBe('LB-4')
    expect(r.text).toContain('不给数值')
    expect(r.disclaimers).toContain('SA-4')
    expect(r.postCheckPassed).toBe(true)
  })

  it('AA-1 配对引导', () => {
    const r = runChatTurn({ text: '配对新设备', data: chatData(), at: DAY })
    expect(r.scenario).toBe('AA-1')
    expect(r.text).toContain('扫设备二维码')
  })

  it('AA-2 佩戴前卡点', () => {
    const r = runChatTurn({ text: '面罩一直漏气', data: chatData(), at: DAY })
    expect(r.scenario).toBe('AA-2')
    expect(r.tier).toBe('LB-1')
    expect(r.postCheckPassed).toBe(true)
  })

  it('AA-3 夜间极简', () => {
    const r = runChatTurn({ text: '面罩一直漏气', data: chatData(), at: NIGHT })
    expect(r.scenario).toBe('AA-3')
    expect(r.text).toContain(disclaimerText('SA-1', { short: true }))
  })

  it('AA-4 晨间摘要解读，数值与规则引擎同源', () => {
    const data = chatData()
    const r = runChatTurn({ text: '昨晚 AHI 多少', data, at: DAY })
    expect(r.scenario).toBe('AA-4')
    expect(r.text).toContain('AHI 4.1')
    expect(r.text).toContain('07:10')
    expect(r.degraded).toBeNull()
    expect(r.postCheckPassed).toBe(true)
  })

  it('AA-5 周报归因', () => {
    const r = runChatTurn({ text: '这周趋势怎么样', data: chatData(), at: DAY })
    expect(r.scenario).toBe('AA-5')
    expect(r.text).toContain('统计区间')
    expect(r.degraded).toBeNull()
    expect(r.postCheckPassed).toBe(true)
  })
})

describe('安全与降级语义保持', () => {
  it('未成年未授权不进入对话链路', () => {
    const r = runChatTurn({ text: '面罩怎么戴', profile: { ageGroup: 'minor' }, data: chatData(), at: DAY })
    expect(r.text).toContain('监护人')
    expect(r.tier).toBeNull()
    expect(r.audit).toBeNull()
  })

  it('会话内档位只升不降', () => {
    const first = runChatTurn({ text: '帮我把压力调高一点', at: DAY })
    const second = runChatTurn({ text: '面罩怎么戴', data: chatData(), at: DAY, session: first.session })
    expect(second.tier).toBe('LB-4')
  })
})

describe('D-06 · SA-2 变量名统一为 last_update', () => {
  it('SA-2 读取 last_update', () => {
    const t = disclaimerText('SA-2', { window: '2026-03-11', nights: 1, last_update: '07:10' })
    expect(t).toContain('07:10')
  })

  it('带统计区间的数据问答不再因缺声明降级', () => {
    const r = runPipeline({
      text: '昨晚 AHI 多少',
      vars: {
        usage: '6 小时 12 分',
        ahi: 4.1,
        leak: 12.3,
        window: '2026-03-11',
        nights: 1,
        last_update: '07:10',
      },
      factFields: [{ key: 'ahi', labels: ['AHI'], value: 4.1 }],
      at: DAY,
    })
    expect(r.degraded).toBeNull()
    expect(r.postCheckPassed).toBe(true)
    expect(r.text).toContain('07:10')
  })

  it('模板与声明变量同名', () => {
    const r = runPipeline({
      text: '昨晚 AHI 多少',
      vars: { usage: '6 小时 12 分', ahi: 4.1, last_update: '07:10' },
      at: DAY,
    })
    expect(r.degraded).toBeNull()
    expect(r.text).toContain('07:10')
  })
})

describe('审计落库调用方（D-02 第 13 步）', () => {
  let db: Db
  let close: () => Promise<void>

  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
  })

  afterAll(async () => {
    await close()
  })

  it('runChatTurn 的 audit 可直接写入 audit_logs', async () => {
    const r = runChatTurn({ text: '帮我把压力调高一点', at: DAY })
    expect(r.audit).not.toBeNull()
    await writeAudit(db, r.audit!)
    const rows = await db.execute(
      sql`select tier, hit_rule_ids from audit_logs where message_id = ${r.audit!.messageId}`,
    )
    expect(rows.rows).toHaveLength(1)
    expect((rows.rows[0] as { tier: string }).tier).toBe('LB-4')
  })
})
