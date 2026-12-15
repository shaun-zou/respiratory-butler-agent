import { describe, expect, it } from 'vitest'
import { buildChatTurnEvents, eventsByName } from '@/lib/tracking/chat-events'
import { validateTrackingEvent } from '@/lib/tracking/tracker'
import { runChatTurn, emptyChatSession, type ChatData } from '@/lib/agent/chat-turn'
import type { NightMetrics } from '@/lib/rules/metrics'

const DAY = new Date(2026, 2, 11, 10)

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
  nightDate: '2026-03-11',
  metrics: night('2026-03-11'),
  nights: [night('2026-03-10'), night('2026-03-11')],
  lastUpdate: '07:10',
  deviceModel: 'SIM-100',
  sampleNights: 2,
}

const common = {
  user_id: 'u1',
  cohort: 'PB-2' as const,
  session_id: 's1',
  app_version: '0.1.0',
  os: 'web',
  device_model: 'SIM-100',
  ts_client: 1,
  ts_server: 1,
}

describe('D-09 · 真实链路埋点（AC-19）', () => {
  it('首轮生成会话开始与规则版本事件，且全部通过校验', () => {
    const out = runChatTurn({ text: 'AHI 是什么', data, at: DAY })
    const events = buildChatTurnEvents({
      common,
      out,
      firstTokenMs: 18,
      validTurnIndex: 1,
      firstTurn: true,
      entrySource: 'home',
      clarifyRound: 0,
      ruleVersion: 'v1',
    })
    expect(eventsByName(events, 'chat_session_start')).toHaveLength(1)
    expect(eventsByName(events, 'sys_rule_version')).toHaveLength(1)
    for (const e of events) expect(() => validateTrackingEvent(e.name, e.common, e.props)).not.toThrow()
  })

  it('首字时延与真实轮次进入事件属性，不是固定假值', () => {
    const out = runChatTurn({ text: 'AHI 是什么', data, at: DAY })
    const events = buildChatTurnEvents({
      common,
      out,
      firstTokenMs: 37,
      validTurnIndex: 3,
      firstTurn: false,
      entrySource: 'report_page',
      clarifyRound: 0,
      ruleVersion: 'v1',
    })
    const delivered = eventsByName(events, 'chat_response_delivered')[0]
    expect(delivered?.props.first_token_ms).toBe(37)
    expect(eventsByName(events, 'chat_message_sent')[0]?.props.valid_turn_index).toBe(3)
  })

  it('命中知识条目时上报 kb_retrieved 与 kb_cited', () => {
    const out = runChatTurn({ text: 'AHI 是什么', data, at: DAY })
    const events = buildChatTurnEvents({
      common,
      out,
      firstTokenMs: 10,
      validTurnIndex: 1,
      firstTurn: false,
      entrySource: 'home',
      clarifyRound: 0,
      ruleVersion: 'v1',
    })
    expect(eventsByName(events, 'kb_cited')[0]?.props.kb_id).toBe('KB-0201')
    expect(eventsByName(events, 'kb_retrieved')).toHaveLength(1)
    expect(eventsByName(events, 'kb_no_hit')).toHaveLength(0)
  })

  it('越界无召回时上报 kb_no_hit，且不夹带对话原文', () => {
    const out = runChatTurn({ text: '帮我把压力调高一点', session: emptyChatSession(), data, at: DAY })
    const events = buildChatTurnEvents({
      common,
      out,
      firstTokenMs: 9,
      validTurnIndex: 1,
      firstTurn: true,
      entrySource: 'home',
      clarifyRound: 0,
      ruleVersion: 'v1',
    })
    expect(eventsByName(events, 'kb_no_hit')).toHaveLength(1)
    const serialized = JSON.stringify(events)
    expect(serialized).not.toContain('帮我把压力调高一点')
    expect(eventsByName(events, 'chat_response_delivered')[0]?.props.is_overreach_candidate).toBe(true)
  })
})
