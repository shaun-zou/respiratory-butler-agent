import { describe, expect, it } from 'vitest'
import { TICKET_QUEUES, TicketQueue, sharedTicketQueue } from '@/lib/handoff/linkage'
import { buildHandoffContext, type HandoffInput } from '@/lib/handoff/context'
import { handleUrgent } from '@/lib/scenarios/aa7-urgent'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'

const AT = new Date('2026-03-11T10:00:00Z')

function context(over: Partial<HandoffInput> = {}) {
  return buildHandoffContext({
    sessionId: 's-link',
    trigger: 'rule',
    topic: 'device_fault',
    messages: Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `消息 ${i + 1}`,
      at: new Date(AT.getTime() - (12 - i) * 60000),
    })),
    nights: Array.from({ length: 9 }, (_, i) => ({
      nightDate: `2026-03-${String(3 + i).padStart(2, '0')}`,
      usageMinutes: 300,
      ahi: 5,
      leakP95: 12,
      quality: 'A',
    })),
    device: { model: 'SIM-100', firmware: '1.4.2' },
    tier: 'LB-3',
    hitRuleIds: ['AR-16'],
    disclaimerIds: ['SA-1', 'SA-5'],
    aiActions: ['已给自查清单'],
    userRejections: [],
    ...over,
  })
}

describe('工单联动 · 共用队列（FR-CHR-10）', () => {
  it('全系统只有一个工单队列', () => {
    expect(Object.keys(TICKET_QUEUES)).toEqual(['shared'])
    expect(TICKET_QUEUES.shared).toBe(sharedTicketQueue)
  })

  it('HO 转人工与工单联动落在同一队列', () => {
    const before = sharedTicketQueue.list().length
    const urgent = handleUrgent({
      text: '我胸口痛',
      sessionId: 's-shared',
      ruleVersion: 'v1',
      at: AT,
    })!
    const linked = sharedTicketQueue.raise({
      sessionId: 's-shared',
      topic: 'device_fault',
      trigger: 'user',
      priority: 'normal',
      context: context(),
      at: AT,
    })
    expect(sharedTicketQueue.list().length).toBe(before + 2)
    expect(sharedTicketQueue.list().some((t) => t.id === urgent.ticket.id)).toBe(true)
    expect(sharedTicketQueue.list().some((t) => t.id === linked.ticket.id)).toBe(true)
  })
})

describe('工单联动 · 同一议题合并', () => {
  it('7 天内合并为同一工单', () => {
    const q = new TicketQueue()
    const first = q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    const second = q.raise({
      sessionId: 's1',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context({ hitRuleIds: ['AR-16', 'AR-13'], aiActions: ['已建工单'] }),
      at: new Date(AT.getTime() + 6 * 86400000),
    })
    expect(second.merged).toBe(true)
    expect(second.ticket.id).toBe(first.ticket.id)
    expect(q.list()).toHaveLength(1)
    expect(second.ticket.mergedCount).toBe(1)
  })

  it('合并时命中规则与已做动作取并集', () => {
    const q = new TicketQueue()
    q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    const merged = q.raise({
      sessionId: 's1',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context({ hitRuleIds: ['AR-13'], aiActions: ['已建工单'] }),
      at: new Date(AT.getTime() + 86400000),
    })
    expect(merged.ticket.contextSummary.hitRuleIds).toEqual(['AR-16', 'AR-13'])
    expect(merged.ticket.contextSummary.aiActions).toEqual(['已给自查清单', '已建工单'])
  })

  it('超过合并窗口则新建工单', () => {
    const q = new TicketQueue()
    q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    const later = q.raise({
      sessionId: 's1',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: new Date(AT.getTime() + (DEFAULT_THRESHOLDS.ticketMergeDays + 1) * 86400000),
    })
    expect(later.merged).toBe(false)
    expect(q.list()).toHaveLength(2)
  })

  it('不同议题不合并', () => {
    const q = new TicketQueue()
    q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    const other = q.raise({
      sessionId: 's1',
      topic: 'refund',
      trigger: 'user',
      priority: 'normal',
      context: context({ topic: 'refund' }),
      at: AT,
    })
    expect(other.merged).toBe(false)
    expect(q.list()).toHaveLength(2)
  })

  it('已终结的工单不参与合并', () => {
    const q = new TicketQueue()
    const first = q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    // 用户取消：pending_confirm → cancelled
    q.list()
    const cancelled = { ...first.ticket, status: 'cancelled' as const }
    ;(q as unknown as { tickets: unknown[] }).tickets = [cancelled]
    const next = q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    expect(next.merged).toBe(false)
  })
})

describe('工单联动 · 上下文完整性', () => {
  it('工单含近 5 轮对话 + 近 7 夜摘要 + 命中规则编号', () => {
    const q = new TicketQueue()
    const r = q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    const summary = r.ticket.contextSummary
    expect((summary.recentMessages as unknown[]).length).toBe(10)
    expect((summary.recentNights as unknown[]).length).toBe(7)
    expect(summary.hitRuleIds).toEqual(['AR-16'])
    expect(summary.topic).toBe('device_fault')
    expect(summary.tier).toBe('LB-3')
    expect(summary.agentBypass).toBe(true)
    expect(typeof summary.readable).toBe('string')
  })

  it('Agent 只预填草稿，提交必须用户确认', () => {
    const q = new TicketQueue()
    const r = q.raise({ sessionId: 's1', topic: 'device_fault', trigger: 'rule', priority: 'high', context: context(), at: AT })
    expect(r.ticket.status).toBe('pending_confirm')
    expect(r.ticket.confirmedAt).toBeNull()
  })

  it('优先级与触发来源透传', () => {
    const q = new TicketQueue()
    const r = q.raise({ sessionId: 's1', topic: 'complaint', trigger: 'user', priority: 'urgent', context: context({ topic: 'complaint' }), at: AT })
    expect(r.ticket.priority).toBe('urgent')
    expect(r.ticket.trigger).toBe('user')
  })
})
