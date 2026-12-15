import { describe, expect, it } from 'vitest'
import type { NightMetrics } from '@/lib/rules/metrics'
import { answerForTopic } from '@/lib/scenarios/aa2-prewearing'
import {
  DISCONNECT_HANDOFF_NIGHTS,
  buildDisconnectView,
  consecutiveLowNights,
  isDisconnectTriggered,
} from '@/lib/scenarios/prep13-disconnect'

function night(date: string, over: Partial<NightMetrics> = {}): NightMetrics {
  return {
    nightDate: date,
    usageMinutes: 360,
    adherenceOk: true,
    ahi: 4.1,
    leakMedian: 8,
    leakP95: 12.3,
    pressureAvg: null,
    pressureP95: null,
    interruptions: 0,
    sampleHours: 6,
    segmentCount: 5,
    quality: 'A',
    isBackfilled: false,
    ...over,
  }
}

const BAD_WORDS = /失败|不达标|依从性差|必须|赶紧|!/ 

describe('PG-11 · 摘机与放弃承接（FR-PREP-13）', () => {
  it('单晚摘机 ≥2 次或戴机 <1 小时才触发', () => {
    expect(isDisconnectTriggered(night('2026-03-10', { interruptions: 2 }))).toBe(true)
    expect(isDisconnectTriggered(night('2026-03-10', { usageMinutes: 40 }))).toBe(true)
    expect(isDisconnectTriggered(night('2026-03-10', { usageMinutes: 360, interruptions: 1 }))).toBe(false)
    expect(isDisconnectTriggered(night('2026-03-10', { quality: 'C', usageMinutes: 40 }))).toBe(false)
    expect(isDisconnectTriggered(null)).toBe(false)
  })

  it('只描述现象并给 1 条改进，不出现评判词', () => {
    const view = buildDisconnectView({
      nights: [night('2026-03-10', { interruptions: 2 })],
      reason: 'leak',
    })
    expect(view.triggered).toBe(true)
    expect(view.fact).toContain('中途停过 2 次')
    expect(view.improvement).toBe(answerForTopic('leak').primary)
    expect(view.text).not.toMatch(BAD_WORDS)
    expect(view.tone).toContain('不用勉强')
    expect(view.exits.length).toBeLessThanOrEqual(2)
    expect(view.disclaimers).toContain('SA-3')
    expect(view.tier).toBe('LB-1')
  })

  it('戴不到 1 小时用「就停了」表述，原因可归到起夜等非卡点', () => {
    const view = buildDisconnectView({ nights: [night('2026-03-10', { usageMinutes: 40 })], reason: 'toilet' })
    expect(view.fact).toContain('就停了')
    expect(view.improvement).toContain('起夜')
    expect(view.reasonLabel).toBe('起夜')
  })

  it('连续 3 晚低使用给转人工候选', () => {
    const nights = [
      night('2026-03-08', { usageMinutes: 40 }),
      night('2026-03-09', { usageMinutes: 30 }),
      night('2026-03-10', { usageMinutes: 50 }),
    ]
    expect(consecutiveLowNights(nights)).toBe(DISCONNECT_HANDOFF_NIGHTS)
    const view = buildDisconnectView({ nights, reason: 'uncomfortable' })
    expect(view.handoffCandidate).toBe(true)
    expect(view.requiresHandoff).toBe(true)
    expect(view.exits.some((e) => e.includes('人工'))).toBe(true)
  })

  it('中断一晚即恢复高使用则不累计连续晚数', () => {
    const nights = [
      night('2026-03-08', { usageMinutes: 40 }),
      night('2026-03-09', { usageMinutes: 380 }),
      night('2026-03-10', { usageMinutes: 45 }),
    ]
    expect(consecutiveLowNights(nights)).toBe(1)
  })

  it('未触发时不给文案与出口', () => {
    const view = buildDisconnectView({ nights: [night('2026-03-10')] })
    expect(view.triggered).toBe(false)
    expect(view.fact).toBeNull()
    expect(view.exits).toHaveLength(0)
  })
})
