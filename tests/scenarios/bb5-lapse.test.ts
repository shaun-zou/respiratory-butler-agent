import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import type { NightMetrics } from '@/lib/rules/metrics'
import {
  LAPSE_CARE_OPTIONS,
  LAPSE_CARE_TEXT,
  LAPSE_DECLINE_TEXT,
  LAPSE_SECOND_ROUND_TEXT,
  answerLapse,
  detectLapseSignal,
  guessBlocker,
  lapseTicketMeta,
} from '@/lib/scenarios/bb5-lapse'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
import { persistChatHandoff } from '@/lib/handoff/chat-handoff'
import { getTicket } from '@/lib/handoff/store'

const AT = new Date('2026-03-11T10:00:00Z')

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 300,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 5,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

const NORMAL_NIGHTS = ['2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11'].map(
  (d) => night(d),
)

function chatData(over: Partial<ChatData> = {}): ChatData {
  const metrics = night('2026-03-11')
  return {
    nightDate: metrics.nightDate,
    metrics,
    nights: NORMAL_NIGHTS,
    deviceModel: 'SIM-100',
    deviceFirmware: '1.4.2',
    sampleNights: 7,
    ...over,
  }
}

describe('BB-5 · 流失信号识别（FR-CHR-08）', () => {
  it('用户表达不想戴了 / 想退机', () => {
    for (const text of ['不想戴了', '我想退机', '实在戴不下去了']) {
      expect(detectLapseSignal({ nights: NORMAL_NIGHTS, text })?.signal).toBe('user_declines')
    }
  })

  it('连续 3 晚未使用', () => {
    const nights = [...NORMAL_NIGHTS.slice(0, 4), night('2026-03-09', { usageMinutes: 0 }), night('2026-03-10', { usageMinutes: 0 }), night('2026-03-11', { usageMinutes: 0 })]
    expect(detectLapseSignal({ nights, text: '' })?.signal).toBe('no_use_3n')
  })

  it('周达标率跌破个人基线 50%', () => {
    const nights = [
      night('2026-03-05', { adherenceOk: false }),
      night('2026-03-06', { adherenceOk: false }),
      night('2026-03-07', { adherenceOk: false }),
      night('2026-03-08', { adherenceOk: false }),
      night('2026-03-09', { adherenceOk: false }),
      night('2026-03-10', { adherenceOk: false }),
      night('2026-03-11', { adherenceOk: true }),
    ]
    expect(detectLapseSignal({ nights, text: '' })?.signal).toBe('adherence_drop_50')
  })

  it('数据正常且无表达时不触发', () => {
    expect(detectLapseSignal({ nights: NORMAL_NIGHTS, text: '昨晚 AHI 多少' })).toBeNull()
  })

  it('卡点猜测只做选项归类', () => {
    expect(guessBlocker('戴着总是漏气')).toBe('漏气')
    expect(guessBlocker('躺下就睡不着')).toBe('入睡难')
    expect(guessBlocker('戴着有点憋闷')).toBe('憋闷')
  })
})

describe('BB-5 · 只发 1 条低打扰关切（AC-30）', () => {
  it('首轮：1 条关切 + 三个卡点选项 + 转人工', () => {
    const a = answerLapse({ text: '不想戴了', signal: 'user_declines', ruleVersion: 'v1', at: AT })
    expect(a.text).toContain(LAPSE_CARE_TEXT)
    expect(LAPSE_CARE_OPTIONS).toEqual(['漏气', '憋闷', '入睡难'])
    for (const o of LAPSE_CARE_OPTIONS) expect(a.text).toContain(o)
    expect(a.careSent).toBe(true)
    expect(a.suppressed).toBe(false)
    expect(a.requiresHandoff).toBe(true)
    expect(a.tier).toBe('LB-2')
    expect(a.ruleIds).toContain('AR-07')
    expect(a.disclaimers).toContain('SA-1')
    expect(a.disclaimers).toContain('SA-3')
    expect(a.postCheckPassed).toBe(true)
  })

  it('次轮：不再劝说，只收口', () => {
    const a = answerLapse({
      text: '不想戴了',
      signal: 'user_declines',
      careAlreadySent: true,
      ruleVersion: 'v1',
      at: AT,
    })
    expect(a.careSent).toBe(false)
    expect(a.suppressed).toBe(true)
    expect(a.text).toContain(LAPSE_SECOND_ROUND_TEXT)
    expect(a.text).not.toContain(LAPSE_CARE_TEXT)
    expect(a.requiresHandoff).toBe(true)
  })

  it('用户明确拒绝沟通：只保留工单内部流转，不触达', () => {
    const a = answerLapse({
      text: '不想戴了，别联系我',
      signal: 'user_declines',
      ruleVersion: 'v1',
      at: AT,
    })
    expect(a.outreachBlocked).toBe(true)
    expect(a.careSent).toBe(false)
    expect(a.text).toContain(LAPSE_DECLINE_TEXT)
    expect(a.text).not.toContain('哪里不太舒服')
  })

  it('工单元数据含建议动作与用户期望', () => {
    const meta = lapseTicketMeta({ careSent: true, outreachBlocked: false })
    expect(meta.topic).toBe('lapse_followup')
    expect(meta.priority).toBe('high')
    expect(meta.recommendedAction).toContain('人工随访')
    expect(meta.userExpectation).toContain('戴不下去')
    expect(meta.aiActions.join('')).toContain('低打扰')
  })
})

describe('BB-5 · 对话链路接入', () => {
  it('表达不想戴了命中 BB-5，并进入完整链路', () => {
    const r = runChatTurn({ text: '不想戴了', sessionId: 's-bb5', data: chatData(), at: AT })
    expect(r.scenario).toBe('BB-5')
    expect(r.lapse?.signal).toBe('user_declines')
    expect(r.lapse?.careSent).toBe(true)
    expect(r.requiresHandoff).toBe(true)
    expect(r.steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13])
  })

  it('同会话第二轮不再劝说', () => {
    const first = runChatTurn({ text: '不想戴了', sessionId: 's-bb5-2', data: chatData(), at: AT })
    const second = runChatTurn({
      text: '不想戴了',
      sessionId: 's-bb5-2',
      data: chatData(),
      at: AT,
      session: first.session,
    })
    expect(second.lapse?.suppressed).toBe(true)
    expect(second.text).not.toContain(LAPSE_CARE_TEXT)
  })

  it('普通漏气问题仍由 AA-2 承接，不被流失预警劫持', () => {
    const r = runChatTurn({ text: '面罩一直漏气', data: chatData(), at: AT })
    expect(r.scenario).toBe('AA-2')
    expect(r.lapse).toBeNull()
  })
})

describe('BB-5 · 人工随访工单上下文（AC-30 / AC-29）', () => {
  let db: Db

  beforeEach(async () => {
    ;({ db } = await createDb())
  })

  it('工单含依从性曲线、卡点猜测、既有干预与建议动作，且待用户确认', async () => {
    const first = runChatTurn({ text: '面罩一直漏气', sessionId: 's-bb5-t', data: chatData(), at: AT })
    const out = runChatTurn({
      text: '戴着总是漏气，不想戴了',
      sessionId: 's-bb5-t',
      data: chatData(),
      at: AT,
      session: first.session,
    })
    expect(out.scenario).toBe('BB-5')
    expect(out.lapse?.blockerGuess).toBe('漏气')

    const created = await persistChatHandoff(db, {
      out,
      sessionId: 's-bb5-t',
      text: '戴着总是漏气，不想戴了',
      data: chatData(),
      at: AT,
    })
    expect(created).not.toBeNull()
    const ticket = created!.ticket
    expect(ticket.status).toBe('pending_confirm')
    expect(ticket.topic).toBe('lapse_followup')
    expect(ticket.priority).toBe('high')
    expect(ticket.confirmedAt).toBeNull()
    expect(ticket.userExpectation).toContain('戴不下去')
    expect(ticket.recommendedAction).toContain('人工随访')

    const summary = ticket.contextSummary as {
      lapse?: {
        signal: string
        blockerGuess: string | null
        adherenceCurve: unknown[]
        interventions: string[]
        careSent: boolean
      }
      aiActions: string[]
      agentBypass: boolean
    }
    expect(summary.lapse?.signal).toBe('user_declines')
    expect(summary.lapse?.blockerGuess).toBe('漏气')
    expect(summary.lapse?.adherenceCurve).toHaveLength(7)
    expect(summary.lapse?.interventions.length).toBeGreaterThan(0)
    expect(summary.lapse?.careSent).toBe(true)
    expect(summary.aiActions.join('')).toContain('低打扰')
    expect(summary.agentBypass).toBe(true)

    const persisted = await getTicket(db, ticket.id)
    expect(persisted?.status).toBe('pending_confirm')
  })

  it('用户拒绝沟通的工单不带二次触达动作', async () => {
    const out = runChatTurn({
      text: '不想戴了，别联系我',
      sessionId: 's-bb5-blocked',
      data: chatData(),
      at: AT,
    })
    const created = await persistChatHandoff(db, {
      out,
      sessionId: 's-bb5-blocked',
      text: '不想戴了，别联系我',
      data: chatData(),
      at: AT,
    })
    const summary = created!.ticket.contextSummary as { lapse?: { outreachBlocked: boolean }; aiActions: string[] }
    expect(summary.lapse?.outreachBlocked).toBe(true)
    expect(summary.aiActions.join('')).toContain('未再触达')
  })
})
