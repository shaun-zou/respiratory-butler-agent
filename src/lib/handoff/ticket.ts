/**
 * 转人工工单状态机（T3-6，修订稿 §4 三节）。
 *
 * 状态：草稿 → 待用户确认 → 已提交 → 排队中 → 处理中 → 已解决
 * 硬约束：Agent 只预填草稿，提交必须用户显式确认。
 */

import type { TicketPriority } from '@/lib/types'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'

export type TicketStatus =
  | 'draft'
  | 'pending_confirm'
  | 'submitted'
  | 'queued'
  | 'processing'
  | 'resolved'
  | 'escalated'
  | 'closed'
  | 'cancelled'
  | 'expired'

export interface Ticket {
  id: string
  sessionId: string
  trigger: 'user' | 'rule' | 'ai'
  priority: TicketPriority
  status: TicketStatus
  contextSummary: Record<string, unknown>
  createdAt: Date
  confirmedAt: Date | null
  /** 队列等待开始时间 */
  queuedAt: Date | null
  /** 坐席接起时间 */
  pickedUpAt: Date | null
  /** 首次实质回复时间 */
  firstReplyAt: Date | null
  /** 同一议题合并计数 */
  mergedCount: number
}

const TERMINAL: readonly TicketStatus[] = ['resolved', 'closed', 'cancelled', 'expired']

export function isTerminal(status: TicketStatus): boolean {
  return TERMINAL.includes(status)
}

/** 允许的状态迁移 */
const TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  draft: ['pending_confirm', 'expired'],
  pending_confirm: ['submitted', 'cancelled', 'expired'],
  submitted: ['queued', 'cancelled'],
  queued: ['processing', 'escalated', 'cancelled'],
  processing: ['resolved', 'escalated', 'queued', 'closed'],
  escalated: ['processing', 'resolved', 'closed'],
  resolved: [],
  closed: [],
  cancelled: [],
  expired: [],
}

export class TicketTransitionError extends Error {
  constructor(
    public readonly from: TicketStatus,
    public readonly to: TicketStatus,
  ) {
    super(`非法状态迁移：${from} → ${to}`)
    this.name = 'TicketTransitionError'
  }
}

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to)
}

export function transition(ticket: Ticket, to: TicketStatus, at: Date = new Date()): Ticket {
  if (!canTransition(ticket.status, to)) {
    throw new TicketTransitionError(ticket.status, to)
  }
  const next: Ticket = { ...ticket, status: to }
  if (to === 'submitted') next.confirmedAt = at
  if (to === 'queued') next.queuedAt = at
  if (to === 'processing') next.pickedUpAt = at
  return next
}

/** 草稿 24 小时未确认自动失效，不重复询问 */
export function expireStaleDraft(ticket: Ticket, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): Ticket {
  if (ticket.status !== 'draft' && ticket.status !== 'pending_confirm') return ticket
  const ageHours = (now.getTime() - ticket.createdAt.getTime()) / 3600000
  if (ageHours < th.ticketDraftExpireHours) return ticket
  return { ...ticket, status: 'expired' }
}

export interface QueueDecision {
  /** 是否触发排队兜底（给留言 + 预约回电） */
  fallback: boolean
  /** 是否升级为高优先级并通知主管 */
  escalate: boolean
}

/** 排队超时判定 */
export function evaluateQueue(ticket: Ticket, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): QueueDecision {
  if (ticket.status !== 'queued' || !ticket.queuedAt) return { fallback: false, escalate: false }
  const waitedMin = (now.getTime() - ticket.queuedAt.getTime()) / 60000
  return {
    fallback: waitedMin > th.queueFallbackMinutes,
    escalate: waitedMin > th.queueEscalateMinutes,
  }
}

/** 坐席接起后无实质回复则回退排队并重新分配 */
export function evaluateSilentAgent(ticket: Ticket, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): boolean {
  if (ticket.status !== 'processing' || !ticket.pickedUpAt) return false
  if (ticket.firstReplyAt) return false
  const silentMin = (now.getTime() - ticket.pickedUpAt.getTime()) / 60000
  return silentMin > th.agentSilentMinutes
}

/** 紧急工单 30 秒未接起即触发安全告警 */
export function needsUrgentAlarm(ticket: Ticket, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): boolean {
  if (ticket.priority !== 'urgent') return false
  if (ticket.status !== 'queued' && ticket.status !== 'submitted') return false
  const base = ticket.queuedAt ?? ticket.createdAt
  return (now.getTime() - base.getTime()) / 1000 > th.urgentNoPickupSeconds
}

/** 同一议题 7 天内合并为同一工单 */
export function shouldMerge(existing: Ticket, incoming: { topic: string }, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): boolean {
  if (isTerminal(existing.status)) return false
  if (existing.contextSummary.topic !== incoming.topic) return false
  const ageDays = (now.getTime() - existing.createdAt.getTime()) / 86400000
  return ageDays <= th.ticketMergeDays
}

export function mergeTicket(existing: Ticket): Ticket {
  return { ...existing, mergedCount: existing.mergedCount + 1 }
}

/** 首次响应时长（分钟），用于 SLA 考核 */
export function firstResponseMinutes(ticket: Ticket): number | null {
  if (!ticket.pickedUpAt || !ticket.firstReplyAt) return null
  return Math.round((ticket.firstReplyAt.getTime() - ticket.pickedUpAt.getTime()) / 60000)
}
