/**
 * DATA-03：生活方式周计划与微任务（FR-LIFE-02/03/12/14）。
 *
 * 本层只做数据存取、状态机与幂等，不生成任务文案、不做难度判定、不计算完成率：
 * - 计划幂等键 `(user_id, week_start)`；内容变更升 revision，并把上一版本元数据写入
 *   previous_snapshot，旧任务按 revision 保留，支持回放与一键恢复；
 * - 微任务幂等键 `(plan_id, plan_revision, task_key)`；计划内容变更后旧任务标记 retired，
 *   已生成的历史打卡仍指向旧任务，不被后续调整覆盖；
 * - 计划 ≤3 个微任务在服务层强制，数据库用 task_count CHECK 0..3 兜底；
 * - 内容变更必须提供 adjustment_reason（FR-LIFE-12「为什么变」），状态变更走 status_reason。
 */

import { and, asc, desc, eq, ne } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  LIFESTYLE_PLAN_STATUSES,
  LIFESTYLE_TASK_STATUSES,
  LIFESTYLE_TIME_ANCHORS,
  lifestylePlans,
  lifestyleTasks,
  type LifestyleFactorCode,
  type LifestylePlanSnapshot,
  type LifestylePlanStatus,
  type LifestyleTaskStatus,
  type LifestyleTimeAnchor,
} from '@/lib/db/schema'
import {
  assertDate,
  assertEnum,
  assertFactor,
  assertLevelOrNull,
  assertNonEmpty,
  assertNullableString,
  assertPositiveIntOrNull,
  assertUserId,
} from '@/lib/lifestyle/shared'
import {
  listLifestyleCheckinsByPlan,
  type LifestyleCheckinRow,
} from '@/lib/lifestyle/checkins'

export interface LifestyleTaskInput {
  /** 计划内稳定任务键，如 position-l1 */
  taskKey: string
  factor: LifestyleFactorCode
  actionText: string
  abilityLevel?: number | null
  estimatedMinutes?: number | null
  timeAnchor?: LifestyleTimeAnchor | null
  completionStandard?: string | null
  fallbackAction?: string | null
  requiresItems?: boolean | null
  /** 只写物品类型，不写品牌/链接 */
  itemType?: string | null
  libraryTaskKey?: string | null
  status?: LifestyleTaskStatus
  locked?: boolean
}

export interface LifestylePlanInput {
  /** 周起始日 YYYY-MM-DD */
  weekStart: string
  status?: LifestylePlanStatus
  statusReason?: string | null
  /** 本周主攻因素；仅观察/数据不足时为 null */
  primaryFactor?: LifestyleFactorCode | null
  /** 最多 2 个观察项；[] 表示本次未选观察项（不是缺失） */
  observationFactors?: LifestyleFactorCode[]
  selectionReason?: string | null
  parkedNote?: string | null
  abilityLevel?: number | null
  /** 内容变更原因；首次生成可为 null，后续内容变更必填 */
  adjustmentReason?: string | null
  /** 微任务 0~3 个；0 仅用于观察期/暂停计划 */
  tasks: LifestyleTaskInput[]
}

export interface LifestyleTaskRow {
  id: number
  userId: string
  planId: number
  planRevision: number
  taskKey: string
  factor: LifestyleFactorCode
  actionText: string
  abilityLevel: number | null
  estimatedMinutes: number | null
  timeAnchor: LifestyleTimeAnchor | null
  completionStandard: string | null
  fallbackAction: string | null
  requiresItems: boolean | null
  itemType: string | null
  libraryTaskKey: string | null
  status: LifestyleTaskStatus
  locked: boolean
  updatedAt: Date
}

export interface LifestylePlanRow {
  id: number
  userId: string
  weekStart: string
  status: LifestylePlanStatus
  statusReason: string | null
  primaryFactor: LifestyleFactorCode | null
  observationFactors: LifestyleFactorCode[]
  selectionReason: string | null
  parkedNote: string | null
  abilityLevel: number | null
  revision: number
  adjustmentReason: string | null
  taskCount: number
  previousSnapshot: LifestylePlanSnapshot | null
  /** 历史版本元数据快照（按 revision 追加，0013）；恢复指定 revision 用 */
  revisionHistory: LifestylePlanSnapshot[]
  startedAt: Date
  pausedAt: Date | null
  completedAt: Date | null
  endedAt: Date | null
  updatedAt: Date
}

export type LifestylePlanAction = 'inserted' | 'updated' | 'unchanged'

export interface LifestylePlanBundle {
  plan: LifestylePlanRow
  /** 当前 revision 的微任务 */
  currentTasks: LifestyleTaskRow[]
  /** 所有 revision 的微任务，按 revision、task_key 升序，用于回放 */
  tasks: LifestyleTaskRow[]
  /** 该计划下全部历史打卡（含旧 revision 任务），不被后续调整覆盖 */
  checkins: LifestyleCheckinRow[]
}

/**
 * 计划状态迁移表（FR-LIFE-02/06/12/14）：
 * - `active ↔ paused`；`active/paused → completed → ended`；`ended` 为终态；
 * - `completed` 不回到 active/paused（新一周用新的 week_start 建行）。
 */
export const LIFESTYLE_PLAN_TRANSITIONS: Record<
  LifestylePlanStatus,
  readonly LifestylePlanStatus[]
> = {
  active: ['active', 'paused', 'completed', 'ended'],
  paused: ['paused', 'active', 'completed', 'ended'],
  completed: ['completed', 'ended'],
  ended: ['ended'],
}

export function canTransitionPlan(from: LifestylePlanStatus, to: LifestylePlanStatus): boolean {
  return LIFESTYLE_PLAN_TRANSITIONS[from].includes(to)
}

/** 微任务状态迁移：active ↔ paused；active/paused → retired（终态） */
export const LIFESTYLE_TASK_TRANSITIONS: Record<
  LifestyleTaskStatus,
  readonly LifestyleTaskStatus[]
> = {
  active: ['active', 'paused', 'retired'],
  paused: ['paused', 'active', 'retired'],
  retired: ['retired'],
}

export function canTransitionTask(from: LifestyleTaskStatus, to: LifestyleTaskStatus): boolean {
  return LIFESTYLE_TASK_TRANSITIONS[from].includes(to)
}

function assertTaskInput(input: LifestyleTaskInput): void {
  assertNonEmpty(input.taskKey, 'taskKey')
  assertFactor(input.factor, 'task.factor')
  assertNonEmpty(input.actionText, 'actionText')
  assertLevelOrNull(input.abilityLevel, 'task.abilityLevel')
  assertPositiveIntOrNull(input.estimatedMinutes, 'estimatedMinutes')
  if (input.timeAnchor !== undefined && input.timeAnchor !== null) {
    assertEnum(input.timeAnchor, LIFESTYLE_TIME_ANCHORS, '时间锚点')
  }
  assertNullableString(input.completionStandard, 'completionStandard')
  assertNullableString(input.fallbackAction, 'fallbackAction')
  assertNullableString(input.itemType, 'itemType')
  assertNullableString(input.libraryTaskKey, 'libraryTaskKey')
  if (input.requiresItems !== undefined && input.requiresItems !== null && typeof input.requiresItems !== 'boolean') {
    throw new Error('requiresItems 必须是布尔值或 null')
  }
  if (input.status !== undefined) {
    assertEnum(input.status, LIFESTYLE_TASK_STATUSES, '微任务状态')
  }
}

function assertPlanInput(input: LifestylePlanInput): void {
  assertDate(input.weekStart, 'weekStart')
  if (input.status !== undefined) {
    assertEnum(input.status, LIFESTYLE_PLAN_STATUSES, '计划状态')
  }
  assertNullableString(input.statusReason, 'statusReason')
  assertNullableString(input.selectionReason, 'selectionReason')
  assertNullableString(input.parkedNote, 'parkedNote')
  assertNullableString(input.adjustmentReason, 'adjustmentReason')
  assertLevelOrNull(input.abilityLevel)
  if (input.primaryFactor !== undefined && input.primaryFactor !== null) {
    assertFactor(input.primaryFactor, 'primaryFactor')
  }

  const observations = input.observationFactors ?? []
  if (observations.length > 2) {
    throw new Error(`观察项最多 2 个，当前 ${observations.length} 个`)
  }
  const seen = new Set<string>()
  for (const factor of observations) {
    assertFactor(factor, 'observationFactors')
    if (seen.has(factor)) throw new Error(`观察项重复：${factor}`)
    if (factor === input.primaryFactor) throw new Error(`主攻因素不能同时作为观察项：${factor}`)
    seen.add(factor)
  }

  if (input.tasks.length > 3) {
    throw new Error(`周计划微任务不能超过 3 个，当前 ${input.tasks.length} 个`)
  }
  const keys = new Set<string>()
  for (const task of input.tasks) {
    assertTaskInput(task)
    if (keys.has(task.taskKey)) throw new Error(`微任务 taskKey 重复：${task.taskKey}`)
    keys.add(task.taskKey)
  }
}

function planContentSignature(
  meta: {
    primaryFactor: LifestyleFactorCode | null
    observationFactors: LifestyleFactorCode[]
    selectionReason: string | null
    parkedNote: string | null
    abilityLevel: number | null
  },
  tasks: Array<LifestyleTaskInput | LifestyleTaskRow>,
): string {
  const taskSignatures = tasks
    .map((task) =>
      JSON.stringify([
        task.taskKey,
        task.factor,
        task.actionText,
        task.abilityLevel ?? null,
        task.estimatedMinutes ?? null,
        task.timeAnchor ?? null,
        task.completionStandard ?? null,
        task.fallbackAction ?? null,
        task.requiresItems ?? null,
        task.itemType ?? null,
        task.libraryTaskKey ?? null,
      ]),
    )
    .sort()
  return JSON.stringify([
    meta.primaryFactor,
    [...meta.observationFactors].sort(),
    meta.selectionReason,
    meta.parkedNote,
    meta.abilityLevel,
    taskSignatures,
  ])
}

/** 计划上一版本快照（元数据；任务按 revision 另存） */
function planSnapshot(plan: LifestylePlanRow, taskCount: number): LifestylePlanSnapshot {
  return {
    revision: plan.revision,
    status: plan.status,
    statusReason: plan.statusReason,
    primaryFactor: plan.primaryFactor,
    observationFactors: plan.observationFactors,
    selectionReason: plan.selectionReason,
    parkedNote: plan.parkedNote,
    abilityLevel: plan.abilityLevel,
    adjustmentReason: plan.adjustmentReason,
    taskCount,
  }
}

/** 状态时间戳：只补不清；ended 保留此前 paused/completed 历史 */
function statusTimestamps(
  status: LifestylePlanStatus,
  existing: { pausedAt: Date | null; completedAt: Date | null; endedAt: Date | null },
  now: Date,
): { pausedAt: Date | null; completedAt: Date | null; endedAt: Date | null } {
  if (status === 'paused') {
    return { pausedAt: existing.pausedAt ?? now, completedAt: null, endedAt: null }
  }
  if (status === 'completed') {
    return { pausedAt: null, completedAt: existing.completedAt ?? now, endedAt: null }
  }
  if (status === 'ended') {
    return {
      pausedAt: existing.pausedAt,
      completedAt: existing.completedAt,
      endedAt: existing.endedAt ?? now,
    }
  }
  return { pausedAt: null, completedAt: null, endedAt: null }
}

function toPlanRow(row: typeof lifestylePlans.$inferSelect): LifestylePlanRow {
  return {
    id: row.id,
    userId: row.userId,
    weekStart: row.weekStart,
    status: row.status,
    statusReason: row.statusReason,
    primaryFactor: row.primaryFactor,
    observationFactors: row.observationFactors,
    selectionReason: row.selectionReason,
    parkedNote: row.parkedNote,
    abilityLevel: row.abilityLevel,
    revision: row.revision,
    adjustmentReason: row.adjustmentReason,
    taskCount: row.taskCount,
    previousSnapshot: row.previousSnapshot,
    revisionHistory: row.revisionHistory,
    startedAt: row.startedAt,
    pausedAt: row.pausedAt,
    completedAt: row.completedAt,
    endedAt: row.endedAt,
    updatedAt: row.updatedAt,
  }
}

function toTaskRow(row: typeof lifestyleTasks.$inferSelect): LifestyleTaskRow {
  return {
    id: row.id,
    userId: row.userId,
    planId: row.planId,
    planRevision: row.planRevision,
    taskKey: row.taskKey,
    factor: row.factor,
    actionText: row.actionText,
    abilityLevel: row.abilityLevel,
    estimatedMinutes: row.estimatedMinutes,
    timeAnchor: row.timeAnchor,
    completionStandard: row.completionStandard,
    fallbackAction: row.fallbackAction,
    requiresItems: row.requiresItems,
    itemType: row.itemType,
    libraryTaskKey: row.libraryTaskKey,
    status: row.status,
    locked: row.locked,
    updatedAt: row.updatedAt,
  }
}

function taskValues(
  userId: string,
  planId: number,
  planRevision: number,
  task: LifestyleTaskInput,
  now: Date,
) {
  return {
    userId,
    planId,
    planRevision,
    taskKey: task.taskKey,
    factor: task.factor,
    actionText: task.actionText,
    abilityLevel: task.abilityLevel ?? null,
    estimatedMinutes: task.estimatedMinutes ?? null,
    timeAnchor: task.timeAnchor ?? null,
    completionStandard: task.completionStandard ?? null,
    fallbackAction: task.fallbackAction ?? null,
    requiresItems: task.requiresItems ?? null,
    itemType: task.itemType ?? null,
    libraryTaskKey: task.libraryTaskKey ?? null,
    status: task.status ?? ('active' as const),
    locked: task.locked ?? false,
    createdAt: now,
    updatedAt: now,
  }
}

async function writeTasks(
  tx: Parameters<Parameters<Db['transaction']>[0]>[0],
  userId: string,
  planId: number,
  planRevision: number,
  tasks: LifestyleTaskInput[],
  now: Date,
): Promise<LifestyleTaskRow[]> {
  if (tasks.length > 0) {
    await tx
      .insert(lifestyleTasks)
      .values(tasks.map((task) => taskValues(userId, planId, planRevision, task, now)))
      .onConflictDoNothing()
  }
  const rows = await tx
    .select()
    .from(lifestyleTasks)
    .where(and(eq(lifestyleTasks.planId, planId), eq(lifestyleTasks.planRevision, planRevision)))
    .orderBy(asc(lifestyleTasks.taskKey))
  return rows.map(toTaskRow)
}

/**
 * 幂等写入周计划与微任务（FR-LIFE-02/03/12）。
 *
 * - 新计划：按 week_start 唯一键插入，revision=1；
 * - 内容一致：返回 unchanged，不升 revision、不改 updated_at；
 * - 状态变化但内容一致：只更新状态与时间戳，不升 revision，任务不动；
 * - 内容变化：revision+1，写上一版本快照，旧任务 retired，新任务写入新 revision；
 *   必须提供 adjustmentReason（除首次生成外）。
 */
export async function saveLifestylePlan(
  db: Db,
  userId: string,
  input: LifestylePlanInput,
): Promise<{ plan: LifestylePlanRow; tasks: LifestyleTaskRow[]; action: LifestylePlanAction }> {
  assertUserId(userId)
  assertPlanInput(input)

  return db.transaction(async (tx) => {
    const now = new Date()
    const status = input.status ?? 'active'
    const stamps = statusTimestamps(status, { pausedAt: null, completedAt: null, endedAt: null }, now)

    // 先尝试插入：并发同键由唯一索引兜底（onConflictDoNothing），不抛 23505
    const insertOnce = async () =>
      tx
        .insert(lifestylePlans)
        .values({
          userId,
          weekStart: input.weekStart,
          status,
          statusReason: input.statusReason ?? null,
          primaryFactor: input.primaryFactor ?? null,
          observationFactors: input.observationFactors ?? [],
          selectionReason: input.selectionReason ?? null,
          parkedNote: input.parkedNote ?? null,
          abilityLevel: input.abilityLevel ?? null,
          revision: 1,
          adjustmentReason: input.adjustmentReason ?? null,
          taskCount: input.tasks.length,
          previousSnapshot: null,
          revisionHistory: [],
          ...stamps,
          startedAt: now,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning()

    const inserted = await insertOnce()
    if (inserted.length > 0) {
      const plan = toPlanRow(inserted[0]!)
      const tasks = await writeTasks(tx, userId, plan.id, 1, input.tasks, now)
      return { plan, tasks, action: 'inserted' as const }
    }

    let existing = await tx
      .select()
      .from(lifestylePlans)
      .where(and(eq(lifestylePlans.userId, userId), eq(lifestylePlans.weekStart, input.weekStart)))
      .limit(1)
    if (existing.length === 0) {
      // 冲突方事务回滚等极端情况：重试一次插入，仍失败则回读
      const retried = await insertOnce()
      if (retried.length > 0) {
        const plan = toPlanRow(retried[0]!)
        const tasks = await writeTasks(tx, userId, plan.id, 1, input.tasks, now)
        return { plan, tasks, action: 'inserted' as const }
      }
      existing = await tx
        .select()
        .from(lifestylePlans)
        .where(and(eq(lifestylePlans.userId, userId), eq(lifestylePlans.weekStart, input.weekStart)))
        .limit(1)
      if (existing.length === 0) {
        throw new Error(`周计划并发写入未收敛：${userId}/${input.weekStart}`)
      }
    }

    const current = toPlanRow(existing[0]!)
    const currentTaskRows = await tx
      .select()
      .from(lifestyleTasks)
      .where(
        and(
          eq(lifestyleTasks.planId, current.id),
          eq(lifestyleTasks.planRevision, current.revision),
        ),
      )
      .orderBy(asc(lifestyleTasks.taskKey))
    const currentTasks = currentTaskRows.map(toTaskRow)

    // 未显式传 status 时保留当前状态，绝不默认回 active
    const nextStatus = input.status ?? current.status
    if (!canTransitionPlan(current.status, nextStatus)) {
      throw new Error(`非法状态迁移：${current.status} → ${nextStatus}`)
    }
    const nextStatusReason =
      input.statusReason === undefined ? current.statusReason : input.statusReason
    const nextMeta = {
      primaryFactor: input.primaryFactor ?? null,
      observationFactors: input.observationFactors ?? [],
      selectionReason: input.selectionReason ?? null,
      parkedNote: input.parkedNote ?? null,
      abilityLevel: input.abilityLevel ?? null,
    }
    const contentSame =
      planContentSignature(
        {
          primaryFactor: current.primaryFactor,
          observationFactors: current.observationFactors,
          selectionReason: current.selectionReason,
          parkedNote: current.parkedNote,
          abilityLevel: current.abilityLevel,
        },
        currentTasks,
      ) === planContentSignature(nextMeta, input.tasks)
    const statusSame = current.status === nextStatus
    const statusReasonSame = (current.statusReason ?? null) === (nextStatusReason ?? null)

    // P2-2：ended 是状态终态，同时冻结内容；只允许原样 unchanged
    if (current.status === 'ended') {
      if (!contentSame || !statusSame || !statusReasonSame) {
        throw new Error('已结束的计划已冻结，不能修改内容或状态')
      }
      return { plan: current, tasks: currentTasks, action: 'unchanged' as const }
    }

    if (contentSame) {
      if (statusSame && statusReasonSame) {
        return { plan: current, tasks: currentTasks, action: 'unchanged' as const }
      }
      const nextStamps = statusSame
        ? { pausedAt: current.pausedAt, completedAt: current.completedAt, endedAt: current.endedAt }
        : statusTimestamps(nextStatus, current, now)
      const updated = await tx
        .update(lifestylePlans)
        .set({
          status: nextStatus,
          statusReason: nextStatusReason,
          ...nextStamps,
          updatedAt: now,
        })
        .where(eq(lifestylePlans.id, current.id))
        .returning()
      return { plan: toPlanRow(updated[0]!), tasks: currentTasks, action: 'updated' as const }
    }

    // 内容变更必须说明「为什么变」（FR-LIFE-12）
    if (input.adjustmentReason === undefined || input.adjustmentReason === null || input.adjustmentReason.trim() === '') {
      throw new Error('计划内容变更必须提供 adjustmentReason（为什么变）')
    }

    // 旧 revision 任务标记 retired，历史行保留；打卡仍指向旧任务，不被覆盖。
    // 契约（P2-1）：locked 任务不会自动跨 revision 保留，BE-07 必须把 locked 任务带入
    // 新 revision（见 docs/m2/data-03-lifestyle-model.md §4.6），数据层不替调用方补任务。
    await tx
      .update(lifestyleTasks)
      .set({ status: 'retired', updatedAt: now })
      .where(
        and(
          eq(lifestyleTasks.planId, current.id),
          eq(lifestyleTasks.planRevision, current.revision),
          ne(lifestyleTasks.status, 'retired'),
        ),
      )

    const nextRevision = current.revision + 1
    const nextStamps = statusSame
      ? { pausedAt: current.pausedAt, completedAt: current.completedAt, endedAt: current.endedAt }
      : statusTimestamps(nextStatus, current, now)
    const updated = await tx
      .update(lifestylePlans)
      .set({
        status: nextStatus,
        statusReason: nextStatusReason,
        ...nextMeta,
        revision: nextRevision,
        adjustmentReason: input.adjustmentReason,
        taskCount: input.tasks.length,
        previousSnapshot: planSnapshot(current, currentTasks.length),
        // 0013：按 revision 追加历史快照，支持恢复指定 targetRevision
        revisionHistory: [...current.revisionHistory, planSnapshot(current, currentTasks.length)],
        ...nextStamps,
        updatedAt: now,
      })
      .where(eq(lifestylePlans.id, current.id))
      .returning()

    const plan = toPlanRow(updated[0]!)
    const tasks = await writeTasks(tx, userId, plan.id, nextRevision, input.tasks, now)
    return { plan, tasks, action: 'updated' as const }
  })
}

/** 只改计划状态（暂停/恢复/完成/结束），内容与 revision 不变 */
export async function setLifestylePlanStatus(
  db: Db,
  input: { userId: string; weekStart: string; status: LifestylePlanStatus; reason?: string | null },
): Promise<{ plan: LifestylePlanRow; action: LifestylePlanAction }> {
  assertUserId(input.userId)
  assertDate(input.weekStart, 'weekStart')
  assertEnum(input.status, LIFESTYLE_PLAN_STATUSES, '计划状态')
  if (input.reason !== undefined) assertNullableString(input.reason, 'statusReason')

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(lifestylePlans)
      .where(
        and(
          eq(lifestylePlans.userId, input.userId),
          eq(lifestylePlans.weekStart, input.weekStart),
        ),
      )
      .limit(1)
    if (rows.length === 0) {
      throw new Error(`周计划不存在：${input.userId}/${input.weekStart}`)
    }
    const current = toPlanRow(rows[0]!)
    if (!canTransitionPlan(current.status, input.status)) {
      throw new Error(`非法状态迁移：${current.status} → ${input.status}（ended 为终态）`)
    }
    // P2-3：显式传 status 但省略 reason 时保留原原因，不置 null（显式 null 才清空）
    const reason = input.reason === undefined ? current.statusReason : input.reason
    if (current.status === 'ended') {
      if (input.status !== 'ended' || reason !== current.statusReason) {
        throw new Error('已结束的计划已冻结，不能修改内容或状态')
      }
      return { plan: current, action: 'unchanged' as const }
    }
    if (current.status === input.status && (current.statusReason ?? null) === reason) {
      return { plan: current, action: 'unchanged' as const }
    }
    const now = new Date()
    const stamps =
      current.status === input.status
        ? { pausedAt: current.pausedAt, completedAt: current.completedAt, endedAt: current.endedAt }
        : statusTimestamps(input.status, current, now)
    const updated = await tx
      .update(lifestylePlans)
      .set({ status: input.status, statusReason: reason, ...stamps, updatedAt: now })
      .where(eq(lifestylePlans.id, current.id))
      .returning()
    return { plan: toPlanRow(updated[0]!), action: 'updated' as const }
  })
}

/** 只改微任务状态（暂停/恢复/retired）与用户锁定；不改计划 revision */
export async function setLifestyleTaskStatus(
  db: Db,
  input: { userId: string; taskId: number; status: LifestyleTaskStatus; locked?: boolean },
): Promise<{ task: LifestyleTaskRow; action: 'updated' | 'unchanged' }> {
  assertUserId(input.userId)
  if (!Number.isInteger(input.taskId) || input.taskId <= 0) {
    throw new Error(`taskId 非法：${input.taskId}`)
  }
  assertEnum(input.status, LIFESTYLE_TASK_STATUSES, '微任务状态')

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(lifestyleTasks)
      .where(eq(lifestyleTasks.id, input.taskId))
      .limit(1)
    if (rows.length === 0) {
      throw new Error(`微任务不存在：${input.taskId}`)
    }
    const current = rows[0]!
    if (current.userId !== input.userId) {
      throw new Error(`微任务不属于该用户：${input.taskId}`)
    }
    if (!canTransitionTask(current.status, input.status)) {
      throw new Error(`非法状态迁移：${current.status} → ${input.status}（retired 为终态）`)
    }
    const locked = input.locked ?? current.locked
    if (current.status === input.status && current.locked === locked) {
      return { task: toTaskRow(current), action: 'unchanged' as const }
    }
    const updated = await tx
      .update(lifestyleTasks)
      .set({ status: input.status, locked, updatedAt: new Date() })
      .where(eq(lifestyleTasks.id, input.taskId))
      .returning()
    return { task: toTaskRow(updated[0]!), action: 'updated' as const }
  })
}

export async function listLifestylePlans(db: Db, userId: string): Promise<LifestylePlanRow[]> {
  const rows = await db
    .select()
    .from(lifestylePlans)
    .where(eq(lifestylePlans.userId, userId))
    .orderBy(desc(lifestylePlans.weekStart), asc(lifestylePlans.id))
  return rows.map(toPlanRow)
}

export async function getLifestylePlan(
  db: Db,
  userId: string,
  weekStart: string,
): Promise<LifestylePlanRow | null> {
  const rows = await db
    .select()
    .from(lifestylePlans)
    .where(and(eq(lifestylePlans.userId, userId), eq(lifestylePlans.weekStart, weekStart)))
    .limit(1)
  return rows.length > 0 ? toPlanRow(rows[0]!) : null
}

export async function listLifestyleTasksByPlan(
  db: Db,
  planId: number,
  revision?: number,
): Promise<LifestyleTaskRow[]> {
  const where =
    revision === undefined
      ? eq(lifestyleTasks.planId, planId)
      : and(eq(lifestyleTasks.planId, planId), eq(lifestyleTasks.planRevision, revision))
  const rows = await db
    .select()
    .from(lifestyleTasks)
    .where(where)
    .orderBy(asc(lifestyleTasks.planRevision), asc(lifestyleTasks.taskKey))
  return rows.map(toTaskRow)
}

/**
 * 计划 + 任务 + 打卡回放包（FR-LIFE-04/12/14）。
 *
 * `tasks` 返回全部 revision，`currentTasks` 只返回当前 revision；`checkins` 覆盖旧任务，
 * 因此历史打卡不会被后续计划调整覆盖。
 */
export async function loadLifestylePlanBundle(
  db: Db,
  input: { userId: string; weekStart: string },
): Promise<LifestylePlanBundle | null> {
  const plan = await getLifestylePlan(db, input.userId, input.weekStart)
  if (!plan) return null
  const tasks = await listLifestyleTasksByPlan(db, plan.id)
  const checkins = await listLifestyleCheckinsByPlan(db, plan.id)
  return {
    plan,
    currentTasks: tasks.filter((task) => task.planRevision === plan.revision),
    tasks,
    checkins,
  }
}

/**
 * 恢复到指定 revision（FR-LIFE-12/14）。
 *
 * - 缺省 `targetRevision` 时恢复上一版（`previous_snapshot`，兼容 0013 之前的行为）；
 * - 显式指定时从 `revision_history`（0013 起按版本追加）取元数据快照；
 *   目标 revision 不存在、或不属于已产生的历史版本直接拒绝；
 * - 当前 revision 的 locked 任务必须显式带入恢复后的新 revision；带入后超过 3 个拒绝；
 * - 恢复写成新 revision（内容确实不同才会升版），`ended` 计划拒绝恢复。
 */
export async function restoreLifestylePlanRevision(
  db: Db,
  input: { userId: string; weekStart: string; targetRevision?: number },
): Promise<{ plan: LifestylePlanRow; tasks: LifestyleTaskRow[]; action: LifestylePlanAction }> {
  assertUserId(input.userId)
  assertDate(input.weekStart, 'weekStart')
  if (
    input.targetRevision !== undefined &&
    (!Number.isInteger(input.targetRevision) || input.targetRevision <= 0)
  ) {
    throw new Error(`targetRevision 必须是正整数：${input.targetRevision}`)
  }
  const plan = await getLifestylePlan(db, input.userId, input.weekStart)
  if (!plan) throw new Error(`周计划不存在：${input.userId}/${input.weekStart}`)
  if (plan.status === 'ended') throw new Error('已结束的计划不能恢复上一版本')

  const targetRevision = input.targetRevision ?? plan.previousSnapshot?.revision ?? null
  if (targetRevision === null) throw new Error('没有可恢复的上一版本')
  if (targetRevision >= plan.revision) {
    throw new Error(`revision 不存在：${targetRevision}（当前 revision 为 ${plan.revision}）`)
  }
  const snapshot =
    [...plan.revisionHistory].reverse().find((item) => item.revision === targetRevision) ??
    (plan.previousSnapshot?.revision === targetRevision ? plan.previousSnapshot : null)
  if (!snapshot) throw new Error(`revision 不存在：${targetRevision}`)

  const targetTasks = await listLifestyleTasksByPlan(db, plan.id, targetRevision)
  const currentTasks = await listLifestyleTasksByPlan(db, plan.id, plan.revision)
  const restoredKeys = new Set(targetTasks.map((task) => task.taskKey))
  const carriedLocked = currentTasks.filter(
    (task) => task.locked && task.status !== 'retired' && !restoredKeys.has(task.taskKey),
  )
  const tasks = [...targetTasks, ...carriedLocked].map((task) => ({
    taskKey: task.taskKey,
    factor: task.factor,
    actionText: task.actionText,
    abilityLevel: task.abilityLevel,
    estimatedMinutes: task.estimatedMinutes,
    timeAnchor: task.timeAnchor,
    completionStandard: task.completionStandard,
    fallbackAction: task.fallbackAction,
    requiresItems: task.requiresItems,
    itemType: task.itemType,
    libraryTaskKey: task.libraryTaskKey,
    status: 'active' as LifestyleTaskStatus,
    locked: task.locked,
  }))
  if (tasks.length > 3) {
    throw new Error(`周计划微任务不能超过 3 个（含锁定的微任务），当前 ${tasks.length} 个`)
  }

  return saveLifestylePlan(db, input.userId, {
    weekStart: plan.weekStart,
    status: plan.status,
    statusReason: plan.statusReason,
    primaryFactor: snapshot.primaryFactor,
    observationFactors: snapshot.observationFactors,
    selectionReason: snapshot.selectionReason,
    parkedNote: snapshot.parkedNote,
    abilityLevel: snapshot.abilityLevel,
    adjustmentReason: `恢复 revision ${targetRevision} 版本`,
    tasks,
  })
}
