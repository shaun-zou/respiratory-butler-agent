import { describe, expect, it } from 'vitest'
import {
  TicketTransitionError,
  canTransition,
  evaluateQueue,
  evaluateSilentAgent,
  expireStaleDraft,
  firstResponseMinutes,
  isTerminal,
  mergeTicket,
  needsUrgentAlarm,
  shouldMerge,
  transition,
  type Ticket,
  type TicketStatus,
} from '@/lib/handoff/ticket'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

function ticket(over: Partial<Ticket> = {}): Ticket {
  return {
    id: 't-1',
    sessionId: 's-1',
    trigger: 'user',
    priority: 'normal',
    status: 'draft',
    contextSummary: { topic: '漏气' },
    createdAt: new Date('2026-03-11T09:00:00Z'),
    confirmedAt: null,
    queuedAt: null,
    pickedUpAt: null,
    firstReplyAt: null,
    mergedCount: 1,
    ...over,
  }
}

function at(minutes: number): Date {
  return new Date(new Date('2026-03-11T09:00:00Z').getTime() + minutes * 60000)
}

describe('状态机 · 合法迁移', () => {
  const PATH: TicketStatus[] = ['draft', 'pending_confirm', 'submitted', 'queued', 'processing', 'resolved']

  it('完整路径可走通', () => {
    let t = ticket()
    for (const to of PATH.slice(1)) t = transition(t, to, at(1))
    expect(t.status).toBe('resolved')
  })

  it('非法迁移抛错', () => {
    expect(() => transition(ticket(), 'processing')).toThrow(TicketTransitionError)
    expect(() => transition(ticket({ status: 'resolved' }), 'queued')).toThrow(TicketTransitionError)
  })

  it('终态不可再迁移', () => {
    for (const s of ['resolved', 'closed', 'cancelled', 'expired'] as const) {
      expect(isTerminal(s)).toBe(true)
      expect(canTransition(s, 'processing')).toBe(false)
    }
  })

  it('提交时记录确认时间', () => {
    const t = transition(ticket({ status: 'pending_confirm' }), 'submitted', at(5))
    expect(t.confirmedAt).toEqual(at(5))
  })

  it('排队与接起分别记录时间', () => {
    let t = transition(ticket({ status: 'submitted' }), 'queued', at(6))
    expect(t.queuedAt).toEqual(at(6))
    t = transition(t, 'processing', at(8))
    expect(t.pickedUpAt).toEqual(at(8))
  })

  it('用户拒绝可取消', () => {
    expect(transition(ticket({ status: 'pending_confirm' }), 'cancelled').status).toBe('cancelled')
  })

  it('处理中可升级', () => {
    expect(transition(ticket({ status: 'processing' }), 'escalated').status).toBe('escalated')
  })

  it('处理中可回退排队', () => {
    expect(transition(ticket({ status: 'processing' }), 'queued').status).toBe('queued')
  })
})

describe('草稿失效', () => {
  it('24 小时内不失效', () => {
    expect(expireStaleDraft(ticket(), at(60 * 23)).status).toBe('draft')
  })

  it('超过 24 小时自动失效', () => {
    expect(expireStaleDraft(ticket(), at(60 * 25)).status).toBe('expired')
  })

  it('待确认状态同样适用', () => {
    expect(expireStaleDraft(ticket({ status: 'pending_confirm' }), at(60 * 25)).status).toBe('expired')
  })

  it('已提交的不受影响', () => {
    expect(expireStaleDraft(ticket({ status: 'submitted' }), at(60 * 100)).status).toBe('submitted')
  })
})

describe('排队超时', () => {
  it('未超 10 分钟不触发兜底', () => {
    const t = ticket({ status: 'queued', queuedAt: at(0) })
    expect(evaluateQueue(t, at(9))).toEqual({ fallback: false, escalate: false })
  })

  it('超过 10 分钟触发兜底', () => {
    const t = ticket({ status: 'queued', queuedAt: at(0) })
    expect(evaluateQueue(t, at(DEFAULT_THRESHOLDS.queueFallbackMinutes + 1)).fallback).toBe(true)
  })

  it('超过 30 分钟触发升级', () => {
    const t = ticket({ status: 'queued', queuedAt: at(0) })
    expect(evaluateQueue(t, at(DEFAULT_THRESHOLDS.queueEscalateMinutes + 1)).escalate).toBe(true)
  })

  it('非排队状态不判定', () => {
    expect(evaluateQueue(ticket({ status: 'processing' }), at(100))).toEqual({
      fallback: false,
      escalate: false,
    })
  })
})

describe('坐席无响应', () => {
  it('接起后 15 分钟无回复需回退', () => {
    const t = ticket({ status: 'processing', pickedUpAt: at(0) })
    expect(evaluateSilentAgent(t, at(DEFAULT_THRESHOLDS.agentSilentMinutes + 1))).toBe(true)
  })

  it('已有首次回复则不回退', () => {
    const t = ticket({ status: 'processing', pickedUpAt: at(0), firstReplyAt: at(2) })
    expect(evaluateSilentAgent(t, at(100))).toBe(false)
  })

  it('未接起不判定', () => {
    expect(evaluateSilentAgent(ticket({ status: 'queued' }), at(100))).toBe(false)
  })
})

describe('紧急工单告警', () => {
  it('30 秒未接起触发告警', () => {
    const t = ticket({ priority: 'urgent', status: 'queued', queuedAt: at(0) })
    expect(needsUrgentAlarm(t, at(1))).toBe(true)
  })

  it('30 秒内不告警', () => {
    const t = ticket({ priority: 'urgent', status: 'queued', queuedAt: at(0) })
    expect(needsUrgentAlarm(t, at(0.2))).toBe(false)
  })

  it('常规优先级不告警', () => {
    const t = ticket({ priority: 'normal', status: 'queued', queuedAt: at(0) })
    expect(needsUrgentAlarm(t, at(100))).toBe(false)
  })

  it('已接起不告警', () => {
    const t = ticket({ priority: 'urgent', status: 'processing', queuedAt: at(0) })
    expect(needsUrgentAlarm(t, at(100))).toBe(false)
  })
})

describe('重复转人工合并', () => {
  it('同议题 7 天内合并', () => {
    expect(shouldMerge(ticket({ status: 'processing' }), { topic: '漏气' }, at(60 * 24 * 3))).toBe(true)
  })

  it('不同议题不合并', () => {
    expect(shouldMerge(ticket({ status: 'processing' }), { topic: '退款' }, at(60 * 24))).toBe(false)
  })

  it('超过 7 天不合并', () => {
    expect(shouldMerge(ticket({ status: 'processing' }), { topic: '漏气' }, at(60 * 24 * 8))).toBe(false)
  })

  it('终态工单不合并', () => {
    expect(shouldMerge(ticket({ status: 'resolved' }), { topic: '漏气' }, at(60))).toBe(false)
  })

  it('合并后计数递增', () => {
    expect(mergeTicket(ticket({ mergedCount: 2 })).mergedCount).toBe(3)
  })
})

describe('首次响应时长', () => {
  it('接起并回复后可得时长', () => {
    const t = ticket({ pickedUpAt: at(0), firstReplyAt: at(4) })
    expect(firstResponseMinutes(t)).toBe(4)
  })

  it('缺任一时间返回 null', () => {
    expect(firstResponseMinutes(ticket({ pickedUpAt: at(0) }))).toBeNull()
    expect(firstResponseMinutes(ticket({ firstReplyAt: at(4) }))).toBeNull()
  })
})
