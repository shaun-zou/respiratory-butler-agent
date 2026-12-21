/**
 * BE-07：生活方式提示时机与打扰控制（FR-LIFE-05）。
 *
 * 复用 RE-03 / BE-08，不另起一套配额：
 * - 提示以 LA-3 非安全类提醒进入 `dispatchNotification`，占用 `reminder_quota_slots` 的
 *   非安全类日预算槽位（非安全类每日 ≤2，档位上限不放宽）；
 * - 夜间 23:30–07:00（含用户自定义加严窗口）不发提示，直接返回 `quiet_hours`，不落库、不占配额；
 * - 生活方式提示每日 ≤1：先查当日 `lifestyle_tip:<localDate>` 落库记录，有则 `lifestyle_daily_cap`；
 *   同日重复/并发同键再由 RE-03 去重键与唯一索引兜底；
 * - 提示类型按本地日派生（`lifestyle_tip:YYYY-MM-DD`），避免 RE-03 同类 48h 冷却把「每日可提示」
 *   变成「每两天才提示」；日预算、档位、静默与去重仍完全复用 RE-03。
 *
 * 不做：真实推送通道、诊断、疗效承诺、跨用户比较。
 */

import { and, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { reminderDispatchRecords, lifestyleCheckins } from '@/lib/db/schema'
import type { LifestyleTaskRow } from '@/lib/lifestyle/plans'
import { reminderDayKey, isQuietAt } from '@/lib/rules/reminder-policy'
import {
  dispatchNotification,
  loadReminderPreference,
  type NotificationDispatchResult,
  type NotificationQuotaState,
} from '@/lib/monitor/notification-quota'
import { localDateKey } from '@/lib/lifestyle/calendar'
import { loadCurrentPlanView, type PlanView } from '@/lib/lifestyle/plan-service'
import { buildTipCopy, factorLabel, timeAnchorLabel } from '@/lib/lifestyle/copy'
import { invalidInput } from '@/lib/lifestyle/errors'

/** 提示类型前缀；完整类型按本地日派生，避免 48h 同类冷却跨日拦截 */
export const LIFESTYLE_TIP_TYPE_PREFIX = 'lifestyle_tip'

export function lifestyleTipType(localDate: string): string {
  return `${LIFESTYLE_TIP_TYPE_PREFIX}:${localDate}`
}

export type LifestyleTipSuppressReason =
  | 'lifestyle_daily_cap'
  | 'already_checked_in'
  | 'quiet_hours'
  | 'no_task'
  | 'no_due_task'
  | 'plan_paused'
  | 'plan_completed'
  | 'plan_ended'
  | 'budget'
  | 'cooldown'
  | 'merge'
  | 'intensity'
  | 'missing'
  | 'rejected'
  | string

export interface LifestyleTipInput {
  userId: string
  at?: Date
  /** 指定微任务；缺省按时间锚点选择当前周计划中到点的任务 */
  taskId?: number | null
  /** 治疗夜；缺省用本地日（提示只用于去重键，不并入治疗夜统计） */
  nightDate?: string | null
}

export interface LifestyleTipResult {
  userId: string
  at: Date
  localDate: string | null
  tip: {
    taskId: number
    taskKey: string
    factor: string
    factorLabel: string
    actionText: string
    timeAnchor: string | null
    timeAnchorLabel: string
  } | null
  delivered: boolean
  suppressReason: LifestyleTipSuppressReason | null
  copy: string
  /** 全局配额快照：提示计入非安全类日预算 */
  quota: {
    counts: NotificationQuotaState['counts']
    remaining: number | null
    urgentRemaining: number | null
    intensity: string
    dailyCap: number
    window: string | null
    localDate: string | null
  } | null
  decision: NotificationDispatchResult['dispatch']['decision'] | null
  record: NotificationDispatchResult['dispatch']['record'] | null
  delivery: NotificationDispatchResult['delivery'] | null
}

/** 锚点时段（小时，右开区间）；`other` 不限制时刻 */
const ANCHOR_HOURS: Record<string, [number, number] | null> = {
  after_device_off: [7, 11],
  morning_digest: [7, 11],
  after_dinner: [18, 21],
  before_bed: [21, 24],
  bedtime_prep: [20, 24],
  home_card: [7, 22],
  other: null,
}

export function isAnchorDue(anchor: string | null, at: Date): boolean {
  if (!anchor) return true
  const window = ANCHOR_HOURS[anchor]
  if (window === null || window === undefined) return true
  const hour = at.getHours() + at.getMinutes() / 60
  return hour >= window[0] && hour < window[1]
}

function planBlockedReason(view: PlanView | null): LifestyleTipSuppressReason | null {
  if (!view) return 'no_task'
  if (view.plan.status === 'paused') return 'plan_paused'
  if (view.plan.status === 'completed') return 'plan_completed'
  if (view.plan.status === 'ended') return 'plan_ended'
  return null
}

function chooseTask(
  view: PlanView,
  input: LifestyleTipInput,
  at: Date,
  checkedTaskIds: Set<number>,
): { task: LifestyleTaskRow | null; reason: LifestyleTipSuppressReason | null } {
  const active = view.currentTasks.filter((task) => task.status === 'active')
  if (active.length === 0) return { task: null, reason: 'no_task' }
  if (input.taskId !== undefined && input.taskId !== null) {
    const task = active.find((item) => item.id === input.taskId) ?? null
    if (!task) return { task: null, reason: 'no_task' }
    // 显式 taskId 也不能绕过时间锚点与当天未打卡
    if (!isAnchorDue(task.timeAnchor, at)) return { task: null, reason: 'no_due_task' }
    if (checkedTaskIds.has(task.id)) return { task: null, reason: 'already_checked_in' }
    return { task, reason: null }
  }
  const unchecked = active.filter((task) => !checkedTaskIds.has(task.id))
  const due = unchecked.filter((task) => isAnchorDue(task.timeAnchor, at))
  if (due.length === 0) {
    const checkedDue = active.some(
      (task) => checkedTaskIds.has(task.id) && isAnchorDue(task.timeAnchor, at),
    )
    return { task: null, reason: checkedDue ? 'already_checked_in' : 'no_due_task' }
  }
  const primary = due.find((task) => task.factor === view.plan.primaryFactor) ?? due[0]!
  return { task: primary, reason: null }
}

function suppressedCopy(reason: LifestyleTipSuppressReason): string {
  if (reason === 'lifestyle_daily_cap') return '今天已经有生活方式提示了，明天再按计划看看。'
  if (reason === 'already_checked_in') return '今天这件事已经记过了，不重复提醒。'
  if (reason === 'quiet_hours') return '现在是夜间免打扰时段，这条提示不下发；日间再按规则判定。'
  if (reason === 'no_task') return '本周计划里暂时没有可提示的微任务。'
  if (reason === 'no_due_task') return '现在没有到时间的微任务，下个时间点再看。'
  if (reason === 'plan_paused') return '计划已暂停，暂不生成提示。'
  if (reason === 'plan_completed') return '本周计划已完成，暂不生成提示。'
  if (reason === 'plan_ended') return '计划已结束，暂不生成提示。'
  if (reason === 'budget') return '今天的提醒额度已用完，这条提示未下发。'
  if (reason === 'cooldown') return '同类提示刚出现过，本次不重复下发。'
  if (reason === 'merge') return '今天已有同类提示，本次不重复下发。'
  if (reason === 'intensity') return '当前提醒强度下，这条提示不主动下发。'
  if (reason === 'missing') return '当前缺少可判定的数据，这条提示不主动下发。'
  if (reason === 'rejected') return '你已关闭这类提示，本次不主动下发。'
  return '本条提示未下发，配额恢复后可按规则再次判定。'
}

/** 串行化提示派发：保证同进程并发请求也先查每日上限再派发（多进程仍以唯一索引兜底） */
let tipTail: Promise<unknown> = Promise.resolve()

function withTipQueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = tipTail.then(fn, fn)
  tipTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/**
 * 生成一条生活方式提示（FR-LIFE-05）。
 *
 * 同一本地日最多 1 条；提示占用全局非安全类日预算；夜间静默不下发。
 */
export async function dispatchLifestyleTip(
  db: Db,
  input: LifestyleTipInput,
): Promise<LifestyleTipResult> {
  if (typeof input.userId !== 'string' || input.userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
  return withTipQueue(() => dispatchTipInQueue(db, input))
}

async function dispatchTipInQueue(db: Db, input: LifestyleTipInput): Promise<LifestyleTipResult> {
  const at = input.at ?? new Date()
  // 不接受调用方 nightDate 改变本地日/去重键：统一按 at 派生，结果 localDate 为实际值
  const localDate = reminderDayKey(at)
  const base: LifestyleTipResult = {
    userId: input.userId,
    at,
    localDate,
    tip: null,
    delivered: false,
    suppressReason: null,
    copy: '',
    quota: null,
    decision: null,
    record: null,
    delivery: null,
  }

  const view = await loadCurrentPlanView(db, { userId: input.userId, at })
  const blocked = planBlockedReason(view)
  if (blocked || !view) {
    const reason = blocked ?? 'no_task'
    return { ...base, suppressReason: reason, copy: suppressedCopy(reason) }
  }

  // 夜间免打扰优先于任务选择：不下发、不落库、不占日预算（FR-LIFE-05）
  const preference = await loadReminderPreference(db, input.userId)
  if (isQuietAt(at, preference.quiet.window)) {
    return { ...base, suppressReason: 'quiet_hours', copy: suppressedCopy('quiet_hours') }
  }

  const checkedRows = localDate
    ? await db
        .select({ taskId: lifestyleCheckins.taskId })
        .from(lifestyleCheckins)
        .where(
          and(
            eq(lifestyleCheckins.userId, input.userId),
            eq(lifestyleCheckins.checkinDate, localDate),
          ),
        )
    : []
  const checkedTaskIds = new Set(checkedRows.map((row) => row.taskId))

  const { task, reason: taskReason } = chooseTask(view, input, at, checkedTaskIds)
  if (!task) {
    const reason = taskReason ?? 'no_task'
    return { ...base, suppressReason: reason, copy: suppressedCopy(reason) }
  }

  const tip = {
    taskId: task.id,
    taskKey: task.taskKey,
    factor: task.factor,
    factorLabel: factorLabel(task.factor),
    actionText: task.actionText,
    timeAnchor: task.timeAnchor,
    timeAnchorLabel: timeAnchorLabel(task.timeAnchor),
  }

  if (!localDate) {
    return { ...base, tip, suppressReason: 'missing', copy: suppressedCopy('missing') }
  }

  const type = lifestyleTipType(localDate)

  // 每日 ≤1：先查当日该类型是否已有记录（delivered / recorded / missing 都算已提示过）
  const existing = await db
    .select({ id: reminderDispatchRecords.id })
    .from(reminderDispatchRecords)
    .where(
      and(
        eq(reminderDispatchRecords.userId, input.userId),
        eq(reminderDispatchRecords.localDate, localDate),
        eq(reminderDispatchRecords.alertType, type),
      ),
    )
    .limit(1)
  if (existing.length > 0) {
    return { ...base, tip, suppressReason: 'lifestyle_daily_cap', copy: suppressedCopy('lifestyle_daily_cap') }
  }

  // 夜间免打扰已在任务选择前拦截；此处只做全局配额派发
  const result = await dispatchNotification(db, {
    userId: input.userId,
    level: 'LA-3',
    type,
    reason: 'LIFESTYLE_TIP',
    nightDate: localDate,
    at,
    quality: 'A',
    isSafety: false,
  })

  const quota = {
    counts: result.quota.counts,
    remaining: result.quota.remaining,
    urgentRemaining: result.quota.urgentRemaining,
    intensity: result.quota.policy.intensity,
    dailyCap: result.quota.policy.dailyCap,
    window: result.quota.window,
    localDate: result.quota.localDate,
  }

  if (!result.dispatch.decision.deliver) {
    const reason = (result.dispatch.decision.suppressReason ?? 'budget') as LifestyleTipSuppressReason
    return {
      ...base,
      tip,
      suppressReason: reason,
      copy: suppressedCopy(reason),
      quota,
      decision: result.dispatch.decision,
      record: result.dispatch.record,
      delivery: result.delivery,
    }
  }

  const tipText = buildTipCopy({
    factor: task.factor,
    actionText: task.actionText,
    fallbackAction: task.fallbackAction,
    timeAnchorLabel: timeAnchorLabel(task.timeAnchor),
  })

  return {
    ...base,
    tip,
    delivered: true,
    suppressReason: null,
    copy: `${tipText} 本条计入每日提醒总量，非安全类每日最多 2 条。`,
    quota,
    decision: result.dispatch.decision,
    record: result.dispatch.record,
    delivery: result.delivery,
  }
}
