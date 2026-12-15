/**
 * 转人工 SLA 展示（PRD V1.2 HO 五节统一口径）。
 *
 * 用户侧等待口径统一「约 3 分钟」（Q5）；首次响应 ≤5/≤10 分钟与排队 >10 分钟兜底为内部 SLA 目标。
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

/** 用户侧等待口径（Q5）：只说「约 3 分钟」，不出现承诺符 */
export const SLA_LABEL_OPEN = `预计等待约 ${WAIT_HINT_MINUTES} 分钟`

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

  // 用户侧只说「约 3 分钟」；首次响应目标（≤5/≤10）只留内部坐席视图（Q5）
  const label =
    ticket.status === 'pending_confirm'
      ? '确认后开始排队'
      : ticket.status === 'queued'
        ? overdue
          ? `已等待 ${waitMinutes} 分钟，超过目标，建议先留言或预约回电`
          : SLA_LABEL_OPEN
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
