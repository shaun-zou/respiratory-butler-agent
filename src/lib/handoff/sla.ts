/**
 * 转人工 SLA 展示（PRD V1.2 HO 五节统一口径）。
 *
 * 用户侧等待口径（Q5）：只有近 30 天实测 P50 ≤3 分钟才对外承诺「约 3 分钟」；
 * P50 不可得或 >3 分钟时一律用「约 3–5 分钟」，不得无条件承诺 3 分钟。
 * 首次响应 ≤5/≤10 分钟与排队 >10 分钟兜底为内部 SLA 目标，不对用户承诺。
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

/** 等待提示目标值（台账 wait_hint_minutes，2026-12-20 负责人确认） */
export const WAIT_HINT_MINUTES = 3
/** P50 不可得或超过目标时的对外区间口径（不得无条件承诺 3 分钟） */
export const WAIT_HINT_RANGE_LABEL = '3–5'
/** 留言回复时限（台账 reply_sla_hours，自然小时连续计，不扣非服务时段） */
export const REPLY_SLA_HOURS = 24

/**
 * 对外等待口径：只有实测 P50 ≤ 3 分钟才写「约 3 分钟」，否则用「约 3–5 分钟」。
 *
 * p50 取自近 30 天坐席实测等待中位数；当前无真实坐席数据（模拟坐席台），
 * 调用方一律传 null，因此对外展示为保守区间。
 */
export function waitHintText(p50Minutes: number | null | undefined): string {
  if (p50Minutes === null || p50Minutes === undefined || !Number.isFinite(p50Minutes)) {
    return `约 ${WAIT_HINT_RANGE_LABEL} 分钟`
  }
  return p50Minutes <= WAIT_HINT_MINUTES
    ? `约 ${WAIT_HINT_MINUTES} 分钟`
    : `约 ${WAIT_HINT_RANGE_LABEL} 分钟`
}

/** 用户侧等待口径（Q5）：不带承诺符；无实测 P50 时用保守区间 */
export const SLA_LABEL_OPEN = `预计等待${waitHintText(null)}`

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

  // 用户侧只说「约 3–5 分钟」（P50 未达标/不可得）；首次响应目标（≤5/≤10）只留内部坐席视图（Q5）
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
