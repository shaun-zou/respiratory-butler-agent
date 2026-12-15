/**
 * 转人工工单持久化与状态机（PRD V1.2 HO 三节 / AC-29）。
 *
 * 草稿由 Agent 预填，提交必须用户显式确认；所有状态变化写 status_history，
 * 同一议题 7 天内合并，避免出现第二个工单队列。
 */

import { and, desc, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { handoffs } from '@/lib/db/schema'
import type { TicketPriority } from '@/lib/types'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import type { HandoffContext } from '@/lib/handoff/context'
import {
  canTransition,
  isTerminal,
  TicketTransitionError,
  type TicketStatus,
} from '@/lib/handoff/ticket'

export type StoredHandoff = typeof handoffs.$inferSelect
export type HandoffTrigger = 'user' | 'rule' | 'ai'

export interface CreateDraftInput {
  sessionId: string
  topic: string
  trigger: HandoffTrigger
  priority: TicketPriority
  context: HandoffContext
  userExpectation?: string | null
  recommendedAction?: string | null
  at?: Date
}

export interface DraftResult {
  ticket: StoredHandoff
  merged: boolean
}

function newTicketId(at: Date): string {
  return `T-${at.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function summarize(context: HandoffContext): Record<string, unknown> {
  return {
    tier: context.tier,
    hitRuleIds: [...context.hitRuleIds],
    disclaimerIds: [...context.disclaimerIds],
    recentMessages: context.recentMessages.map((m) => ({
      role: m.role,
      content: m.content,
      at: m.at.toISOString(),
    })),
    recentNights: context.recentNights.map((n) => ({ ...n })),
    device: context.device,
    aiActions: [...context.aiActions],
    userRejections: [...context.userRejections],
    emotionalFlag: context.emotionalFlag,
    plan: context.plan,
    lapse: context.lapse,
    readable: context.readable,
    sanitized: context.sanitized,
    /** Agent 退居旁路：接通后不插话（AC-15） */
    agentBypass: true,
  }
}

function historyEntry(
  status: TicketStatus,
  at: Date,
  by: 'user' | 'agent' | 'system',
  note?: string,
): { status: string; at: string; by: 'user' | 'agent' | 'system'; note?: string } {
  return note ? { status, at: at.toISOString(), by, note } : { status, at: at.toISOString(), by }
}

/**
 * 生成工单草稿（pending_confirm）。
 * 草稿不会自动提交；用户确认后才进入 submitted/queued。
 */
export async function createDraft(db: Db, input: CreateDraftInput): Promise<DraftResult> {
  const at = input.at ?? new Date()
  const rows = await db
    .select()
    .from(handoffs)
    .where(and(eq(handoffs.sessionId, input.sessionId), eq(handoffs.topic, input.topic)))
    .orderBy(desc(handoffs.createdAt))

  const mergeable = rows.find((r) => {
    if (isTerminal(r.status as TicketStatus)) return false
    return at.getTime() - r.createdAt.getTime() <= DEFAULT_THRESHOLDS.ticketMergeDays * 86400000
  })

  if (mergeable) {
    const nextHistory = [
      ...mergeable.statusHistory,
      historyEntry(mergeable.status as TicketStatus, at, 'system', '同一议题合并'),
    ]
    const [updated] = await db
      .update(handoffs)
      .set({
        contextSummary: {
          ...mergeable.contextSummary,
          ...summarize(input.context),
          mergedAt: at.toISOString(),
        },
        mergedCount: mergeable.mergedCount + 1,
        statusHistory: nextHistory,
        updatedAt: at,
      })
      .where(eq(handoffs.id, mergeable.id))
      .returning()
    if (!updated) throw new Error('工单合并失败')
    return { ticket: updated, merged: true }
  }

  const id = newTicketId(at)
  const [created] = await db
    .insert(handoffs)
    .values({
      id,
      sessionId: input.sessionId,
      trigger: input.trigger,
      priority: input.priority,
      status: 'pending_confirm',
      topic: input.topic,
      contextSummary: { ...summarize(input.context), topic: input.topic },
      statusHistory: [
        historyEntry('draft', at, 'system'),
        historyEntry('pending_confirm', at, 'system', '待用户确认'),
      ],
      messages: [],
      callback: null,
      userExpectation: input.userExpectation ?? null,
      recommendedAction: input.recommendedAction ?? null,
      mergedCount: 0,
      createdAt: at,
      updatedAt: at,
    })
    .returning()
  if (!created) throw new Error('工单草稿创建失败')
  return { ticket: created, merged: false }
}

export async function listTickets(db: Db, sessionId: string): Promise<StoredHandoff[]> {
  return db.select().from(handoffs).where(eq(handoffs.sessionId, sessionId)).orderBy(desc(handoffs.createdAt))
}

export async function getTicket(db: Db, id: string): Promise<StoredHandoff | null> {
  const [row] = await db.select().from(handoffs).where(eq(handoffs.id, id)).limit(1)
  return row ?? null
}

/** 用户确认：pending_confirm → submitted → queued，记确认与排队时间 */
export async function confirmTicket(db: Db, id: string, at: Date = new Date()): Promise<StoredHandoff> {
  const ticket = await getTicket(db, id)
  if (!ticket) throw new Error('工单不存在')
  if (ticket.status === 'submitted' || ticket.status === 'queued') return ticket
  if (ticket.status !== 'pending_confirm') {
    throw new TicketTransitionError(ticket.status as TicketStatus, 'submitted')
  }
  const history = [
    ...ticket.statusHistory,
    historyEntry('submitted', at, 'user', '用户确认提交'),
    historyEntry('queued', at, 'system', '进入人工队列'),
  ]
  const [updated] = await db
    .update(handoffs)
    .set({
      status: 'queued',
      confirmedAt: at,
      queuedAt: at,
      statusHistory: history,
      updatedAt: at,
    })
    .where(eq(handoffs.id, id))
    .returning()
  if (!updated) throw new Error('工单确认失败')
  return updated
}

export async function cancelTicket(db: Db, id: string, at: Date = new Date()): Promise<StoredHandoff> {
  const ticket = await getTicket(db, id)
  if (!ticket) throw new Error('工单不存在')
  if (!canTransition(ticket.status as TicketStatus, 'cancelled')) {
    throw new TicketTransitionError(ticket.status as TicketStatus, 'cancelled')
  }
  const [updated] = await db
    .update(handoffs)
    .set({
      status: 'cancelled',
      statusHistory: [...ticket.statusHistory, historyEntry('cancelled', at, 'user', '用户取消')],
      updatedAt: at,
    })
    .where(eq(handoffs.id, id))
    .returning()
  if (!updated) throw new Error('工单取消失败')
  return updated
}

/** 坐席侧流转（演示用）：按状态机推进，写留痕 */
export async function advanceTicket(
  db: Db,
  id: string,
  to: TicketStatus,
  at: Date = new Date(),
  note?: string,
): Promise<StoredHandoff> {
  const ticket = await getTicket(db, id)
  if (!ticket) throw new Error('工单不存在')
  if (!canTransition(ticket.status as TicketStatus, to)) {
    throw new TicketTransitionError(ticket.status as TicketStatus, to)
  }
  const [updated] = await db
    .update(handoffs)
    .set({
      status: to,
      pickedUpAt: to === 'processing' ? at : ticket.pickedUpAt,
      resolvedAt: to === 'resolved' ? at : ticket.resolvedAt,
      closedAt: to === 'closed' ? at : ticket.closedAt,
      statusHistory: [...ticket.statusHistory, historyEntry(to, at, 'agent', note)],
      updatedAt: at,
    })
    .where(eq(handoffs.id, id))
    .returning()
  if (!updated) throw new Error('工单状态更新失败')
  return updated
}

export async function recordMessage(
  db: Db,
  id: string,
  role: 'user' | 'agent' | 'system',
  content: string,
  at: Date = new Date(),
): Promise<StoredHandoff> {
  const ticket = await getTicket(db, id)
  if (!ticket) throw new Error('工单不存在')
  const text = content.trim()
  if (!text) throw new Error('留言不能为空')
  const [updated] = await db
    .update(handoffs)
    .set({
      messages: [...ticket.messages, { role, content: text.slice(0, 1000), at: at.toISOString() }],
      firstReplyAt: role === 'agent' && !ticket.firstReplyAt ? at : ticket.firstReplyAt,
      updatedAt: at,
    })
    .where(eq(handoffs.id, id))
    .returning()
  if (!updated) throw new Error('留言保存失败')
  return updated
}

export async function recordCallback(
  db: Db,
  id: string,
  phone: string,
  window: string,
  at: Date = new Date(),
): Promise<StoredHandoff> {
  const ticket = await getTicket(db, id)
  if (!ticket) throw new Error('工单不存在')
  if (!/^1\d{10}$/.test(phone.trim())) throw new Error('请填写 11 位手机号')
  const [updated] = await db
    .update(handoffs)
    .set({
      callback: { phone: phone.trim(), window: window.trim() || '尽快', createdAt: at.toISOString() },
      statusHistory: [...ticket.statusHistory, historyEntry(ticket.status as TicketStatus, at, 'user', '预约回电')],
      updatedAt: at,
    })
    .where(eq(handoffs.id, id))
    .returning()
  if (!updated) throw new Error('回电登记失败')
  return updated
}

/** 草稿 24 小时未确认自动失效，不重复询问（AC-29） */
export async function expireStaleDrafts(
  db: Db,
  now: Date = new Date(),
  th: Thresholds = DEFAULT_THRESHOLDS,
): Promise<number> {
  const rows = await db.select().from(handoffs).where(eq(handoffs.status, 'pending_confirm'))
  let count = 0
  for (const row of rows) {
    const ageHours = (now.getTime() - row.createdAt.getTime()) / 3600000
    if (ageHours < th.ticketDraftExpireHours) continue
    await db
      .update(handoffs)
      .set({
        status: 'expired',
        statusHistory: [...row.statusHistory, historyEntry('expired', now, 'system', '草稿 24 小时未确认')],
        updatedAt: now,
      })
      .where(eq(handoffs.id, row.id))
    count += 1
  }
  return count
}
