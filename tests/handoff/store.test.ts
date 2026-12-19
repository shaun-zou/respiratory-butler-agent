import { beforeEach, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { handoffs } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { buildHandoffContext, type HandoffInput } from '@/lib/handoff/context'
import {
  advanceTicket,
  cancelTicket,
  confirmTicket,
  createDraft,
  expireStaleDrafts,
  getTicket,
  recordCallback,
  recordMessage,
} from '@/lib/handoff/store'
import { slaFor } from '@/lib/handoff/sla'
import { TicketTransitionError } from '@/lib/handoff/ticket'

const AT = new Date('2026-03-11T10:00:00Z')
let db: Db

function context(over: Partial<HandoffInput> = {}) {
  return buildHandoffContext({
    sessionId: 's-store',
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

beforeEach(async () => {
  ;({ db } = await createDb())
})

describe('D-04 · 工单落库与状态机', () => {
  it('创建草稿即落库且待用户确认，不自动提交', async () => {
    const { ticket, merged } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      userExpectation: '希望今天有人联系',
      recommendedAction: '人工核对设备故障',
      at: AT,
    })
    expect(merged).toBe(false)
    expect(ticket.status).toBe('pending_confirm')
    expect(ticket.confirmedAt).toBeNull()
    expect(ticket.queuedAt).toBeNull()
    expect(ticket.statusHistory.map((h) => h.status)).toEqual(['draft', 'pending_confirm'])
    expect(ticket.contextSummary.agentBypass).toBe(true)
    expect(ticket.contextSummary.recentMessages).toHaveLength(10)
    expect(ticket.contextSummary.recentNights).toHaveLength(7)
    expect(ticket.userExpectation).toBe('希望今天有人联系')
    expect(ticket.recommendedAction).toBe('人工核对设备故障')
  })

  it('仅用户确认后进入提交/排队，并记录确认时间', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: AT,
    })
    const confirmed = await confirmTicket(db, ticket.id, new Date(AT.getTime() + 60000))
    expect(confirmed.status).toBe('queued')
    expect(confirmed.confirmedAt?.toISOString()).toBe('2026-03-11T10:01:00.000Z')
    expect(confirmed.queuedAt?.toISOString()).toBe('2026-03-11T10:01:00.000Z')
    expect(confirmed.statusHistory.map((h) => h.status)).toEqual([
      'draft',
      'pending_confirm',
      'submitted',
      'queued',
    ])
  })

  it('重复确认是幂等的：不重复写 submitted/queued 留痕', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: AT,
    })
    const first = await confirmTicket(db, ticket.id, AT)
    const second = await confirmTicket(db, ticket.id, new Date(AT.getTime() + 60000))
    expect(second.status).toBe('queued')
    expect(second.confirmedAt?.toISOString()).toBe(first.confirmedAt?.toISOString())
    expect(second.statusHistory.filter((h) => h.status === 'submitted')).toHaveLength(1)
    expect(second.statusHistory.filter((h) => h.status === 'queued')).toHaveLength(1)
  })

  it('取消后不能再确认，取消是终态', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'user',
      priority: 'normal',
      context: context(),
      at: AT,
    })
    const cancelled = await cancelTicket(db, ticket.id, AT)
    expect(cancelled.status).toBe('cancelled')
    await expect(confirmTicket(db, ticket.id, AT)).rejects.toBeInstanceOf(TicketTransitionError)
  })

  it('同一会话同议题 7 天内合并，不新建第二个队列', async () => {
    const first = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: AT,
    })
    const second = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context({ hitRuleIds: ['AR-16', 'AR-13'], aiActions: ['已建工单'] }),
      at: new Date(AT.getTime() + 6 * 86400000),
    })
    expect(second.merged).toBe(true)
    expect(second.ticket.id).toBe(first.ticket.id)
    expect(second.ticket.mergedCount).toBe(1)
    const rows = await db.select().from(handoffs).where(eq(handoffs.id, first.ticket.id))
    expect(rows).toHaveLength(1)
  })

  it('留言与预约回电落库，留言不改变待确认状态', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'user',
      priority: 'normal',
      context: context(),
      at: AT,
    })
    const messaged = await recordMessage(db, ticket.id, 'user', '晚上 7 点后联系', AT)
    expect(messaged.status).toBe('pending_confirm')
    expect(messaged.messages.at(-1)?.content).toBe('晚上 7 点后联系')

    const called = await recordCallback(db, ticket.id, '13800138000', '今天晚上', AT)
    expect(called.callback?.phone).toBe('13800138000')
    expect(called.callback?.window).toBe('今天晚上')
  })

  it('坐席流转按状态机推进并写留痕', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'rule',
      priority: 'high',
      context: context(),
      at: AT,
    })
    await confirmTicket(db, ticket.id, AT)
    const processing = await advanceTicket(db, ticket.id, 'processing', new Date(AT.getTime() + 120000))
    expect(processing.pickedUpAt?.toISOString()).toBe('2026-03-11T10:02:00.000Z')
    const resolved = await advanceTicket(db, ticket.id, 'resolved', new Date(AT.getTime() + 300000))
    expect(resolved.resolvedAt?.toISOString()).toBe('2026-03-11T10:05:00.000Z')
    expect(resolved.statusHistory.at(-1)?.status).toBe('resolved')
  })

  it('草稿 24 小时未确认自动失效且不重复询问', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'user',
      priority: 'normal',
      context: context(),
      at: AT,
    })
    const count = await expireStaleDrafts(db, new Date(AT.getTime() + 25 * 3600000))
    expect(count).toBe(1)
    const expired = await getTicket(db, ticket.id)
    expect(expired?.status).toBe('expired')
  })
})

describe('D-04 · SLA 展示', () => {
  it('排队超过 10 分钟触发留言/回电兜底', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'device_fault',
      trigger: 'user',
      priority: 'normal',
      context: context(),
      at: AT,
    })
    await confirmTicket(db, ticket.id, AT)
    const queued = (await getTicket(db, ticket.id))!
    const sla = slaFor(queued, new Date(AT.getTime() + 12 * 60000))
    expect(sla.statusText).toBe('排队中')
    expect(sla.waitMinutes).toBe(12)
    expect(sla.fallback).toBe(true)
    expect(sla.overdue).toBe(true)
    expect(sla.targetMinutes).toBe(10)
  })

  it('紧急工单首次响应目标 5 分钟', async () => {
    const { ticket } = await createDraft(db, {
      sessionId: 's-store',
      topic: 'urgent_symptom',
      trigger: 'rule',
      priority: 'urgent',
      context: context({ topic: 'urgent_symptom' }),
      at: AT,
    })
    await confirmTicket(db, ticket.id, AT)
    const queued = (await getTicket(db, ticket.id))!
    expect(slaFor(queued, AT).targetMinutes).toBe(5)
  })
})
