/**
 * PG-27 消息中心（FR-MON-07/08/09；AC-11）。
 *
 * 提醒历史 + 当日打扰预算余量 + 静默时段状态。
 * 只读 alert_deliveries 与 events 的既有记录，不新造提醒。
 */

import type { AlertLevel } from '@/lib/types'

export interface DeliveryRow {
  id: number
  eventId: number
  channel: string
  deliveredAt: Date | null
  suppressedReason: string | null
  userFeedback: string | null
  nightDate: string | null
  eventType: string | null
  alertLevel: AlertLevel | null
}

export interface ReminderItem {
  id: number
  title: string
  level: AlertLevel | null
  status: 'delivered' | 'suppressed'
  statusText: string
  channel: string
  at: string | null
  nightDate: string | null
  /** 只读跳转：消息点击后进入对应落点页（PG-27） */
  href: string
}

/** 事件类型 → 落点页（只读映射，不新增提醒） */
const TYPE_HREF: Record<string, string> = {
  leak: '/reports/metric?m=leak',
  ahi: '/reports/metric?m=ahi',
  event: '/reports/metric?m=ahi',
  spo2: '/reports/visit-pack',
  usage: '/reports/morning',
  adherence: '/reports/morning',
  device: '/setup',
}

export interface MessageCenterView {
  items: ReminderItem[]
  empty: boolean
  budget: { limit: number; used: number; remaining: number }
  silent: { active: boolean; label: string }
}

const TYPE_LABEL: Record<string, string> = {
  leak: '漏气提醒',
  ahi: '呼吸事件提醒',
  event: '呼吸事件提醒',
  spo2: '血氧提醒',
  usage: '使用时长提醒',
  adherence: '依从性提醒',
  device: '设备提醒',
}

const SUPPRESS_LABEL: Record<string, string> = {
  silent: '静默时段内只落库，不推送',
  budget: '当日打扰预算已用尽，顺延至次日',
  merge: '同一时段合并为一条',
  cooldown: '冷却期内不重复提醒',
  rejected: '你标记为不需要',
  missing: '数据不足，未触达',
  scenario: '场景合并，未单独触达',
}

function startOfDay(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()
}

/** LA-4 安全类不占非安全类每日预算 */
function countsTowardBudget(row: DeliveryRow): boolean {
  return row.suppressedReason === null && row.alertLevel !== 'LA-4' && row.deliveredAt !== null
}

export function buildMessageCenter(input: {
  rows: readonly DeliveryRow[]
  now: Date
  budgetLimit: number
  silent: { active: boolean; label: string }
}): MessageCenterView {
  const dayStart = startOfDay(input.now)
  const today = input.now.getTime() + 24 * 3600 * 1000
  const used = input.rows.filter((r) => {
    if (!countsTowardBudget(r)) return false
    const t = r.deliveredAt!.getTime()
    return t >= dayStart && t < today
  }).length

  const items: ReminderItem[] = input.rows
    .map((row) => {
      const suppressed = row.suppressedReason !== null
      return {
        id: row.id,
        title: TYPE_LABEL[row.eventType ?? ''] ?? '设备提醒',
        level: row.alertLevel,
        status: suppressed ? ('suppressed' as const) : ('delivered' as const),
        statusText: suppressed
          ? (SUPPRESS_LABEL[row.suppressedReason!] ?? '已抑制')
          : `已通过${row.channel === 'push' ? '推送' : '站内'}触达`,
        channel: row.channel,
        at: row.deliveredAt ? row.deliveredAt.toISOString() : null,
        nightDate: row.nightDate,
        href: TYPE_HREF[row.eventType ?? ''] ?? '/reports/morning',
      }
    })
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))

  return {
    items,
    empty: items.length === 0,
    budget: {
      limit: input.budgetLimit,
      used,
      remaining: Math.max(0, input.budgetLimit - used),
    },
    silent: input.silent,
  }
}
