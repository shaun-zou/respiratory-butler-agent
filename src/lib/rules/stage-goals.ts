/**
 * 首周阶段目标与提醒规则（FR-PREP-04/06/07/08、FR-MON-08，AC-08）。
 *
 * 阶段目标：第 1/3/7/14/28 天各一个单一目标，达成即解锁下一阶段。
 * 提醒规则：默认免打扰时段 23:30–07:00 内非安全类静默；安全类不允许全关，
 * 只能降为「仅站内标记不推送」，可穿透的按夜间穿透清单处理。
 */

import { PENETRABLE } from '@/lib/rules/night-penetration'

export interface StageGoal {
  day: number
  goal: string
  tip: string
}

/** 阶段节点：第 1/3/7/14/28 天 */
export const STAGE_NODES: readonly number[] = [1, 3, 7, 14, 28]

export const STAGE_GOALS: readonly StageGoal[] = [
  { day: 1, goal: '戴上并入睡', tip: '今晚只做一件事：把面罩戴上，躺下就行。' },
  { day: 3, goal: '连续 2 小时不摘机', tip: '中途想摘先坐起来缓一缓，再戴回去。' },
  { day: 7, goal: '每晚使用 ≥4 小时', tip: '把戴机时间提前一点，更容易戴够。' },
  { day: 14, goal: '连续 3 晚 ≥4 小时', tip: '固定一个上床时间，身体更容易适应。' },
  { day: 28, goal: '一周 5 晚 ≥4 小时', tip: '这已经是稳定使用的节奏，继续保持。' },
]

/** 当前阶段：不超过第 day 天的最近节点；未到第 1 天按第 1 天 */
export function stageForDay(day: number): StageGoal {
  let current = STAGE_GOALS[0]!
  for (const g of STAGE_GOALS) {
    if (g.day <= day) current = g
  }
  return current
}

/** 下一阶段；已是最后阶段时返回 null */
export function nextStage(day: number): StageGoal | null {
  return STAGE_GOALS.find((g) => g.day > day) ?? null
}

export function isStageNode(day: number): boolean {
  return STAGE_NODES.includes(day)
}

/** 区间内应下发的阶段节点（含首尾） */
export function stageNodesBetween(fromDay: number, toDay: number): StageGoal[] {
  return STAGE_GOALS.filter((g) => g.day >= fromDay && g.day <= toDay)
}

export const DEFAULT_DND = { start: '23:30', end: '07:00' } as const

export type SafetyPushMode = 'full' | 'in_app_only'

export interface ReminderPolicy {
  dndStart: string
  dndEnd: string
  safetyPush: SafetyPushMode
}

export const DEFAULT_REMINDER_POLICY: ReminderPolicy = {
  dndStart: DEFAULT_DND.start,
  dndEnd: DEFAULT_DND.end,
  safetyPush: 'full',
}

export interface PolicyRequest {
  disableSafety?: boolean
  dndStart?: string
  dndEnd?: string
}

/** 用户改动提醒策略；关闭安全类提醒一律降级为仅站内标记，并回显原因 */
export function applyPolicyRequest(
  policy: ReminderPolicy,
  request: PolicyRequest,
): { policy: ReminderPolicy; notes: string[] } {
  const next: ReminderPolicy = {
    dndStart: request.dndStart ?? policy.dndStart,
    dndEnd: request.dndEnd ?? policy.dndEnd,
    safetyPush: policy.safetyPush,
  }
  const notes: string[] = []

  if (request.dndStart !== undefined || request.dndEnd !== undefined) {
    notes.push(`免打扰时段已改为 ${next.dndStart}–${next.dndEnd}，该时段内非安全类提醒静默。`)
  }

  if (request.disableSafety === true) {
    next.safetyPush = 'in_app_only'
    notes.push('安全类提醒不能全关，已改为仅站内标记不推送。')
  }

  return { policy: next, notes }
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((v) => Number(v))
  return (h ?? 0) * 60 + (m ?? 0)
}

export function inDnd(at: Date, policy: ReminderPolicy = DEFAULT_REMINDER_POLICY): boolean {
  const m = at.getHours() * 60 + at.getMinutes()
  const start = minutesOf(policy.dndStart)
  const end = minutesOf(policy.dndEnd)
  return start <= end ? m >= start && m < end : m >= start || m < end
}

export type ReminderReason =
  | 'ok'
  | 'dnd'
  | 'merged'
  | 'safety_penetration'
  | 'safety_in_app_only'

export interface ReminderDecision {
  /** 是否推送 */
  push: boolean
  /** 站内是否留痕（始终留痕，兜底用） */
  inAppMark: boolean
  reason: ReminderReason
}

export interface ReminderInput {
  at: Date
  isSafety: boolean
  /** 安全类的穿透理由（夜间穿透清单） */
  penetrableReason?: string
  policy?: ReminderPolicy
  /** 同一时段已有提醒：合并为一条 */
  sameSlotMerged?: boolean
}

export function decideReminder(input: ReminderInput): ReminderDecision {
  const policy = input.policy ?? DEFAULT_REMINDER_POLICY

  if (input.sameSlotMerged === true) {
    return { push: false, inAppMark: true, reason: 'merged' }
  }

  if (!inDnd(input.at, policy)) {
    return { push: true, inAppMark: true, reason: 'ok' }
  }

  if (!input.isSafety) {
    return { push: false, inAppMark: true, reason: 'dnd' }
  }

  if (policy.safetyPush === 'in_app_only') {
    return { push: false, inAppMark: true, reason: 'safety_in_app_only' }
  }

  if (input.penetrableReason !== undefined && PENETRABLE.includes(input.penetrableReason as never)) {
    return { push: true, inAppMark: true, reason: 'safety_penetration' }
  }

  return { push: false, inAppMark: true, reason: 'dnd' }
}
