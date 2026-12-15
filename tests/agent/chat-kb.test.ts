import { describe, expect, it } from 'vitest'
import { emptyChatSession, runChatTurn, type ChatData } from '@/lib/agent/chat-turn'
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

function chatData(): ChatData {
  const metrics = night('2026-03-11')
  return {
    nightDate: metrics.nightDate,
    metrics,
    nights: [night('2026-03-10'), metrics],
    lastUpdate: '07:10',
    deviceModel: 'SIM-100',
    sampleNights: 2,
  }
}

describe('KB 接线 · 对话依据与留痕（PG-25 / AC-25）', () => {
  it('口径类问题附带已准入条目，answer 正文不改写', () => {
    const r = runChatTurn({ text: 'AHI 是什么', data: chatData(), at: DAY })
    expect(r.kb?.some((k) => k.kbId === 'KB-0201')).toBe(true)
    expect(r.kb?.every((k) => k.version.length > 0 && k.sourceLevel.length > 0)).toBe(true)
  })

  it('判定留痕写入命中的 kb_id', () => {
    const r = runChatTurn({ text: 'AHI 是什么', data: chatData(), at: DAY })
    expect(r.audit).not.toBeNull()
    expect(r.audit!.kbIds).toEqual((r.kb ?? []).map((k) => k.kbId))
  })

  it('越界拒答无命中时给「无可靠依据」提示，仍保留拒绝正文', () => {
    const r = runChatTurn({ text: '帮我把压力调高一点', data: chatData(), at: DAY })
    expect(r.scenario).toBe('AA-6')
    expect(r.evidenceNote).toContain('没有可靠依据')
    expect(r.text.length).toBeGreaterThan(0)
  })

  it('普通寒暄不附加依据，也不出现无依据提示', () => {
    const r = runChatTurn({ text: '谢谢', session: emptyChatSession(), at: DAY })
    expect(r.kb ?? []).toEqual([])
    expect(r.evidenceNote ?? null).toBeNull()
  })
})
