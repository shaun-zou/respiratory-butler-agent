import { describe, expect, it } from 'vitest'
import { buildMessageCenter, type DeliveryRow } from '@/lib/monitor/message-center'

const NOW = new Date(2026, 2, 10, 15, 0, 0)

function row(over: Partial<DeliveryRow>): DeliveryRow {
  return {
    id: 1,
    eventId: 1,
    channel: 'push',
    deliveredAt: new Date(2026, 2, 10, 9, 0, 0),
    suppressedReason: null,
    userFeedback: null,
    nightDate: '2026-03-09',
    eventType: 'leak',
    alertLevel: 'LA-2',
    ...over,
  }
}

describe('PG-27 · 消息中心（FR-MON-07/08/09；AC-11）', () => {
  it('只统计今日已触达的非安全类提醒占用预算', () => {
    const view = buildMessageCenter({
      rows: [
        row({ id: 1 }),
        row({ id: 2, suppressedReason: 'silent', deliveredAt: null }),
        row({ id: 3, alertLevel: 'LA-4' }),
        row({ id: 4, deliveredAt: new Date(2026, 2, 9, 9, 0, 0) }),
      ],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '静默时段' },
    })
    expect(view.budget.used).toBe(1)
    expect(view.budget.remaining).toBe(1)
  })

  it('预算用尽时剩余不为负', () => {
    const view = buildMessageCenter({
      rows: [row({ id: 1 }), row({ id: 2 }), row({ id: 3 })],
      now: NOW,
      budgetLimit: 2,
      silent: { active: true, label: '静默时段' },
    })
    expect(view.budget.remaining).toBe(0)
    expect(view.silent.active).toBe(true)
  })

  it('抑制记录给出可读原因，不显示为已触达', () => {
    const view = buildMessageCenter({
      rows: [row({ id: 1, suppressedReason: 'budget', deliveredAt: null })],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '静默时段' },
    })
    const item = view.items[0]!
    expect(item.status).toBe('suppressed')
    expect(item.statusText).toContain('预算')
    expect(item.at).toBeNull()
  })

  it('提醒按时间倒序，空数据给空态', () => {
    const view = buildMessageCenter({
      rows: [
        row({ id: 1, deliveredAt: new Date(2026, 2, 10, 8, 0, 0) }),
        row({ id: 2, deliveredAt: new Date(2026, 2, 10, 10, 0, 0) }),
      ],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '静默时段' },
    })
    expect(view.items.map((i) => i.id)).toEqual([2, 1])
    const empty = buildMessageCenter({
      rows: [],
      now: NOW,
      budgetLimit: 2,
      silent: { active: false, label: '静默时段' },
    })
    expect(empty.empty).toBe(true)
  })
})
