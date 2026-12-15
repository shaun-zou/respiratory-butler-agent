/**
 * 转人工 SLA 展示（PRD V1.2 HO 五节统一口径）。
 *
 * 等待提示 ≤3 分钟；首次响应紧急/高 ≤5 分钟、常规 ≤10 分钟；排队 >10 分钟触发兜底。
 */

import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import type { StoredHandoff } from '@/lib/handoff/store'
import {
  evaluateQueue,
  firstResponseMinutes,
  needsUrgentAlarm,
  type Ticket,
  type TicketStatus,
} from '@/lib/handoff/ticket'

export const WAIT_HINT_MINUTES = 3

const STATUS_TEXT: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待你确认',
  submitted: '已提交',
  queued: '排队中',
  processing: '处理中',
  escalated: '已升级',
  resolved: '已解决',
  closed: '已关闭',
  cancelled: '已取消',
  expired: '已失效',
}

export interface SlaView {
  status: string
  statusText: string
  waitMinutes: number
  targetMinutes: number
  waitHintMinutes: number
  remainingMinutes: number
  overdue: boolean
  fallback: boolean
  urgentAlarm: boolean
  firstResponseMinutes: number | null
  label: string
}

function asTicket(ticket: StoredHandoff): Ticket {
  return {
    id: ticket.id,
    sessionId: ticket.sessionId,
    trigger: ticket.trigger as Ticket['trigger'],
    priority: ticket.priority as Ticket['priority'],
    status: ticket.status as TicketStatus,
    contextSummary: ticket.contextSummary,
    createdAt: ticket.createdAt,
    confirmedAt: ticket.confirmedAt,
    queuedAt: ticket.queuedAt,
    pickedUpAt: ticket.pickedUpAt,
    firstReplyAt: ticket.firstReplyAt,
    mergedCount: ticket.mergedCount,
  }
}

export function slaFor(ticket: StoredHandoff, now: Date = new Date(), th: Thresholds = DEFAULT_THRESHOLDS): SlaView {
  const targetMinutes =
    ticket.priority === 'urgent' || ticket.priority === 'high'
      ? th.firstResponseUrgentMinutes
      : th.firstResponseNormalMinutes
  const base = ticket.queuedAt ?? ticket.createdAt
  const waitMinutes = Math.max(0, Math.floor((now.getTime() - base.getTime()) / 60000))
  const queue = evaluateQueue(asTicket(ticket), now, th)
  const active = ticket.status === 'queued' || ticket.status === 'submitted'
  const overdue = active && waitMinutes > targetMinutes
  const remainingMinutes = active ? Math.max(0, targetMinutes - waitMinutes) : 0
  const firstResp = firstResponseMinutes(asTicket(ticket))

  const label =
    ticket.status === 'pending_confirm'
      ? '确认后开始排队'
      : ticket.status === 'queued'
        ? overdue
          ? `已等待 ${waitMinutes} 分钟，超过 ${targetMinutes} 分钟目标`
          : `预计等待 ≤${WAIT_HINT_MINUTES} 分钟，首次响应目标 ≤${targetMinutes} 分钟`
        : ticket.status === 'processing'
          ? '坐席已接起'
          : firstResp !== null
            ? `首次响应 ${firstResp} 分钟`
            : STATUS_TEXT[ticket.status] ?? ticket.status

  return {
    status: ticket.status,
    statusText: STATUS_TEXT[ticket.status] ?? ticket.status,
    waitMinutes,
    targetMinutes,
    waitHintMinutes: WAIT_HINT_MINUTES,
    remainingMinutes,
    overdue,
    fallback: queue.fallback || (ticket.status === 'queued' && waitMinutes > th.queueFallbackMinutes),
    urgentAlarm: needsUrgentAlarm(asTicket(ticket), now, th),
    firstResponseMinutes: firstResp,
    label,
  }
}
