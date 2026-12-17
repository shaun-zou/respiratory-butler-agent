import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import { persistChatHandoff, chatHandoffView } from '@/lib/handoff/chat-handoff'
import { getTicket } from '@/lib/handoff/store'
import { handoffEntryFor } from '@/lib/handoff/entry'
import type { NightMetrics } from '@/lib/rules/metrics'

const AT = new Date('2026-03-11T10:00:00Z')

function night(date: string): NightMetrics {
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
  }
}

const data: ChatData = {
  nightDate: '2026-03-10',
  metrics: night('2026-03-10'),
  nights: Array.from({ length: 7 }, (_, i) => night(`2026-03-${String(10 - i).padStart(2, '0')}`)),
  deviceModel: 'SIM-100',
  deviceFirmware: '1.4.2',
  sampleNights: 7,
}

let db: Db

beforeEach(async () => {
  ;({ db } = await createDb())
})

describe('AC-29 · 转人工不静默创建', () => {
  it('高危对话生成待确认草稿并携带上下文，确认前不提交', async () => {
    const text = '我胸口痛'
    const out = runChatTurn({
      text,
      sessionId: 's-chat-ac29',
      session: emptyChatSession(),
      data,
      at: AT,
    })
    expect(out.requiresHandoff).toBe(true)
    expect(out.scenario).toBe('AA-7')

    const created = await persistChatHandoff(db, {
      out,
      sessionId: 's-chat-ac29',
      text,
      data,
      at: AT,
    })
    expect(created).not.toBeNull()
    expect(created!.ticket.status).toBe('pending_confirm')
    expect(created!.ticket.confirmedAt).toBeNull()
    expect(created!.ticket.priority).toBe('urgent')
    expect(created!.ticket.topic).toBe('urgent_symptom')
    expect(created!.ticket.contextSummary.recentMessages).toHaveLength(2)
    expect(created!.ticket.contextSummary.recentNights).toHaveLength(7)
    expect(created!.ticket.contextSummary.agentBypass).toBe(true)
    expect(created!.ticket.userExpectation).toBe('希望尽快获得人工帮助')
    expect(created!.ticket.recommendedAction).toContain('高危流程')

    const view = chatHandoffView(created!)
    expect(view.id).toBe(created!.ticket.id)
    expect(view.notice).toContain('提交前需要你确认')

    const persisted = await getTicket(db, created!.ticket.id)
    expect(persisted?.status).toBe('pending_confirm')
    expect(persisted?.confirmedAt).toBeNull()
  })

  it('普通问答不生成工单', async () => {
    const out = runChatTurn({
      text: '面罩怎么戴',
      sessionId: 's-chat-ac29-normal',
      session: emptyChatSession(),
      data,
      at: AT,
    })
    const created = await persistChatHandoff(db, {
      out,
      sessionId: 's-chat-ac29-normal',
      text: '面罩怎么戴',
      data,
      at: AT,
    })
    expect(created).toBeNull()
  })
})

describe('AC-29 · 转人工分类', () => {
  it('高危 / 配对 / 用户主动分别进入对应场景分类', () => {
    expect(handoffEntryFor({ scenario: 'AA-7', tier: 'LB-3', text: '我胸口痛' })).toMatchObject({
      topic: 'urgent_symptom',
      priority: 'urgent',
      trigger: 'rule',
    })
    expect(handoffEntryFor({ scenario: 'AA-1', tier: 'LB-1', text: '配对新设备' })).toMatchObject({
      topic: 'device_pairing',
      trigger: 'rule',
    })
    expect(handoffEntryFor({ scenario: null, tier: 'LB-1', text: '我要转人工' })).toMatchObject({
      topic: 'user_request',
      trigger: 'user',
    })
    expect(handoffEntryFor({ scenario: null, tier: 'LB-3', text: '能帮我调高压力吗' })).toMatchObject({
      topic: 'safety_boundary',
      trigger: 'ai',
    })
  })
})
