/**
 * BE-07：生活方式周计划生成、调整与微任务状态（FR-LIFE-02/03/06/12/14）。
 *
 * 在 DATA-03 数据层之上补服务语义：
 * - 周计划统一按周一生成（DATA-03 §10 P2-5 由 BE-07 统一口径）；
 * - 计划 ≤3 个微任务：服务层强校验（含锁定的微任务），超过直接拒绝，不依赖数据库 CHECK 兜底；
 * - locked 微任务跨 revision **必须显式带入**：数据层不会自动保留（DATA-03 §4.6），
 *   本服务在改版时自动把当前锁定任务并入新 revision；若并入后超过 3 个则拒绝改版；
 * - ended 计划内容冻结：除数据层已有约束外，BE-07 把任务状态/锁定变更也视为内容变更并拒绝（§4.1「任何内容变更都拒绝」）；
 * - 能力级调整只按 PRD FR-LIFE-12 的完成率阈值（<30% 降级、30–80% 维持、连续两周 ≥80% 升级），
 *   不新增临床阈值；没有数据时 `completionRate=null`，不写 0。
 */

import { and, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  lifestylePlans,
  lifestyleTasks,
  type LifestyleFactorCode,
  type LifestylePlanStatus,
  type LifestyleTaskStatus,
} from '@/lib/db/schema'
import {
  getLifestylePlan,
  listLifestylePlans,
  loadLifestylePlanBundle,
  restoreLifestylePlanRevision,
  saveLifestylePlan,
  setLifestylePlanStatus,
  setLifestyleTaskStatus,
  type LifestylePlanBundle,
  type LifestylePlanInput,
  type LifestylePlanRow,
  type LifestyleTaskInput,
  type LifestyleTaskRow,
} from '@/lib/lifestyle/plans'
import { clearPauseResumeAcks } from '@/lib/lifestyle/engagement-ack'
import { loadFactorSelection } from '@/lib/lifestyle/factor-service'
import { listLifestyleFactors } from '@/lib/lifestyle/factors'
import { pickLibraryTask, toTaskInput } from '@/lib/lifestyle/library'
import { localDateKey, mondayOf } from '@/lib/lifestyle/calendar'
import {
  NO_PRIMARY_NOTE,
  PARKED_NOTE,
  defaultSelectionReason,
  factorLabel,
} from '@/lib/lifestyle/copy'
import {
  invalidInput,
  planEndedFrozen,
  planNotFound,
  taskLimitExceeded,
  taskNotFound,
} from '@/lib/lifestyle/errors'

export interface PlanCompletion {
  /** 当前 revision 的有效任务数（真实计数，0 表示没有任务） */
  taskCount: number
  /** 应打卡的任务日数；无任务时为 null（缺失不写 0） */
  expectedTaskDays: number | null
  /** 已落库打卡数（真实计数） */
  checkedCount: number
  doneCount: number
  alternativeCount: number
  notDoneCount: number
  /** (done + alternative) / expectedTaskDays；无任务/无应打卡日时为 null */
  completionRate: number | null
  /** 计划已过天数（1..7）；无法判定时为 null */
  elapsedDays: number | null
}

export interface PlanView {
  userId: string
  plan: LifestylePlanRow
  currentTasks: LifestyleTaskRow[]
  tasks: LifestyleTaskRow[]
  checkins: LifestylePlanBundle['checkins']
  completion: PlanCompletion
  lockedTaskKeys: string[]
  copy: string
  lockedNote: string
}

export interface GeneratePlanInput {
  userId: string
  /** 任意日期；服务会归一到该周周一 */
  weekStart?: string
  at?: Date
  primaryFactor?: LifestyleFactorCode | null
  observationFactors?: LifestyleFactorCode[]
  abilityLevel?: number | null
  tasks?: LifestyleTaskInput[]
  /** 同周已有计划且内容变化时必填 */
  adjustmentReason?: string | null
}

export interface GeneratePlanResult {
  userId: string
  weekStart: string
  weekStartNormalized: boolean
  action: 'inserted' | 'updated' | 'unchanged'
  plan: LifestylePlanRow
  tasks: LifestyleTaskRow[]
  currentTasks: LifestyleTaskRow[]
  abilityLevel: number | null
  carriedLockedTaskKeys: string[]
  /** 上一周完成率（用于解释本周难度）；无上一周/无任务时为 null */
  previousCompletionRate: number | null
  adjustment: 'none' | 'downgrade' | 'maintain' | 'upgrade'
  copy: string
}

export interface AdjustPlanInput {
  userId: string
  weekStart: string
  primaryFactor?: LifestyleFactorCode | null
  observationFactors?: LifestyleFactorCode[]
  abilityLevel?: number | null
  tasks?: LifestyleTaskInput[]
  adjustmentReason?: string | null
  status?: LifestylePlanStatus
  statusReason?: string | null
}

export interface AdjustPlanResult {
  action: 'inserted' | 'updated' | 'unchanged'
  plan: LifestylePlanRow
  tasks: LifestyleTaskRow[]
  currentTasks: LifestyleTaskRow[]
  carriedLockedTaskKeys: string[]
  copy: string
}

function assertUser(userId: string): void {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
}

function assertFactor(value: LifestyleFactorCode | null | undefined): void {
  if (value === null || value === undefined) return
  const allowed: LifestyleFactorCode[] = [
    'weight',
    'alcohol_sedative',
    'position',
    'congestion_allergy',
    'sleep_regularity',
    'exercise_timing',
  ]
  if (!allowed.includes(value)) throw invalidInput(`未知的生活方式因素：${value}`)
}

function assertAbility(value: number | null | undefined): void {
  if (value === null || value === undefined) return
  if (!Number.isInteger(value) || value < 1 || value > 3) {
    throw invalidInput(`abilityLevel 必须是 1~3 的整数或 null：${value}`)
  }
}

function normalizeObservations(
  primary: LifestyleFactorCode | null,
  observations: LifestyleFactorCode[],
): LifestyleFactorCode[] {
  const unique: LifestyleFactorCode[] = []
  for (const factor of observations) {
    assertFactor(factor)
    if (factor === primary) continue
    if (!unique.includes(factor)) unique.push(factor)
  }
  if (unique.length > 2) throw invalidInput(`观察项最多 2 个，当前 ${unique.length} 个`)
  return unique
}

function taskRowToInput(task: LifestyleTaskRow, locked = task.locked): LifestyleTaskInput {
  return {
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
    status: 'active',
    locked,
  }
}

/** 任务内容签名：用于判断「只改状态」还是「内容变化」 */
function taskSignature(task: LifestyleTaskInput | LifestyleTaskRow): string {
  return JSON.stringify([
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
  ])
}

function planSignature(
  meta: {
    primaryFactor: LifestyleFactorCode | null
    observationFactors: LifestyleFactorCode[]
    abilityLevel: number | null
  },
  tasks: Array<LifestyleTaskInput | LifestyleTaskRow>,
): string {
  return JSON.stringify([
    meta.primaryFactor,
    [...meta.observationFactors].sort(),
    meta.abilityLevel,
    tasks.map(taskSignature).sort(),
  ])
}

/** 完成率：以「任务 × 已过天数」为分母，换做法也计为完成；无任务时返回 null */
export function computeCompletion(
  bundle: Pick<LifestylePlanBundle, 'plan' | 'currentTasks' | 'checkins'>,
  at: Date = new Date(),
): PlanCompletion {
  const tasks = bundle.currentTasks.filter((task) => task.status !== 'retired')
  const taskIds = new Set(tasks.map((task) => task.id))
  const relevant = bundle.checkins.filter((checkin) => taskIds.has(checkin.taskId))
  const doneCount = relevant.filter((row) => row.status === 'done').length
  const alternativeCount = relevant.filter((row) => row.status === 'alternative').length
  const notDoneCount = relevant.filter((row) => row.status === 'not_done').length

  const today = localDateKey(at)
  const start = bundle.plan.weekStart
  const end = (() => {
    const date = new Date(`${start}T12:00:00`)
    date.setDate(date.getDate() + 6)
    return localDateKey(date)
  })()
  const elapsedDays =
    today < start
      ? null
      : Math.max(
          1,
          Math.min(
            7,
            Math.round(
              (new Date(`${(today > end ? end : today)}T12:00:00`).getTime() -
                new Date(`${start}T12:00:00`).getTime()) /
                86400000,
            ) + 1,
          ),
        )

  const taskCount = tasks.length
  const expectedTaskDays =
    taskCount === 0 || elapsedDays === null ? null : taskCount * elapsedDays
  const completionRate =
    expectedTaskDays === null || expectedTaskDays === 0
      ? null
      : Math.round(((doneCount + alternativeCount) / expectedTaskDays) * 1000) / 1000

  return {
    taskCount,
    expectedTaskDays,
    checkedCount: relevant.length,
    doneCount,
    alternativeCount,
    notDoneCount,
    completionRate,
    elapsedDays,
  }
}

/**
 * 按指定起止日计算完成率（归因执行段用），不读取当前时刻。
 * 起止日均含；分母为「有效任务 × 期间天数」。
 */
export function computeCompletionForPeriod(
  bundle: Pick<LifestylePlanBundle, 'plan' | 'currentTasks' | 'checkins'>,
  periodStart: string,
  periodEnd: string,
): PlanCompletion {
  const tasks = bundle.currentTasks.filter((task) => task.status !== 'retired')
  const taskIds = new Set(tasks.map((task) => task.id))
  const relevant = bundle.checkins.filter(
    (checkin) =>
      taskIds.has(checkin.taskId) &&
      checkin.checkinDate >= periodStart &&
      checkin.checkinDate <= periodEnd,
  )
  const doneCount = relevant.filter((row) => row.status === 'done').length
  const alternativeCount = relevant.filter((row) => row.status === 'alternative').length
  const notDoneCount = relevant.filter((row) => row.status === 'not_done').length

  const days =
    Math.round(
      (new Date(`${periodEnd}T12:00:00`).getTime() - new Date(`${periodStart}T12:00:00`).getTime()) /
        86400000,
    ) + 1
  const elapsedDays = days > 0 ? days : null
  const taskCount = tasks.length
  const expectedTaskDays =
    taskCount === 0 || elapsedDays === null ? null : taskCount * elapsedDays
  const completionRate =
    expectedTaskDays === null || expectedTaskDays === 0
      ? null
      : Math.round(((doneCount + alternativeCount) / expectedTaskDays) * 1000) / 1000

  return {
    taskCount,
    expectedTaskDays,
    checkedCount: relevant.length,
    doneCount,
    alternativeCount,
    notDoneCount,
    completionRate,
    elapsedDays,
  }
}

function planCopy(status: LifestylePlanStatus): string {
  if (status === 'paused') return '计划已暂停，先保留记录，不生成新的微任务。'
  if (status === 'completed') return '本周计划已完成，内容保留，可随时回看打卡。'
  if (status === 'ended') return '计划已结束，内容与任务已冻结。'
  return '本周先做这一件；其他因素这周先不动。'
}

const LOCKED_NOTE = '你手动锁定的微任务会跨版本带入，不会因自动调整而丢失。'

/** 读取计划视图：任务 + 打卡 + 完成率 + 锁定任务；计划不存在返回 null */
export async function loadPlanView(
  db: Db,
  input: { userId: string; weekStart: string; at?: Date },
): Promise<PlanView | null> {
  assertUser(input.userId)
  const bundle = await loadLifestylePlanBundle(db, input)
  if (!bundle) return null
  return {
    userId: input.userId,
    plan: bundle.plan,
    currentTasks: bundle.currentTasks,
    tasks: bundle.tasks,
    checkins: bundle.checkins,
    completion: computeCompletion(bundle, input.at ?? new Date()),
    lockedTaskKeys: bundle.currentTasks
      .filter((task) => task.locked && task.status !== 'retired')
      .map((task) => task.taskKey),
    copy: planCopy(bundle.plan.status),
    lockedNote: LOCKED_NOTE,
  }
}

/** 上一周计划（严格早于目标周） */
async function previousPlan(
  db: Db,
  userId: string,
  weekStart: string,
): Promise<LifestylePlanRow | null> {
  const plans = await listLifestylePlans(db, userId)
  return plans.find((plan) => plan.weekStart < weekStart) ?? null
}

async function completionOfPlan(db: Db, userId: string, weekStart: string, at: Date) {
  const bundle = await loadLifestylePlanBundle(db, { userId, weekStart })
  return bundle ? computeCompletion(bundle, at) : null
}

function buildLibraryTasks(
  primary: LifestyleFactorCode | null,
  observations: LifestyleFactorCode[],
  level: number,
  limit: number,
): LifestyleTaskInput[] {
  if (!primary || limit <= 0) return []
  const tasks: LifestyleTaskInput[] = []
  const primaryTask = pickLibraryTask(primary, level)
  tasks.push(toTaskInput(primaryTask))
  if (limit <= 1) return tasks
  for (const factor of observations) {
    if (tasks.length >= limit) break
    const candidate = pickLibraryTask(
      factor,
      Math.min(level, 2),
      tasks.map((task) => task.taskKey),
    )
    if (tasks.some((task) => task.taskKey === candidate.taskKey)) continue
    tasks.push(toTaskInput(candidate))
  }
  return tasks.slice(0, limit)
}

function mergeLockedTasks(
  tasks: LifestyleTaskInput[],
  locked: LifestyleTaskInput[],
): LifestyleTaskInput[] {
  const byKey = new Map<string, LifestyleTaskInput>()
  for (const task of tasks) byKey.set(task.taskKey, { ...task, locked: task.locked ?? false })
  for (const task of locked) {
    // 锁定优先：同键任务强制保留 locked=true；不在新任务里的锁定任务追加进来
    byKey.set(task.taskKey, { ...task, locked: true })
  }
  const merged = [...byKey.values()]
  if (merged.length > 3) throw taskLimitExceeded(merged.length)
  return merged
}

/**
 * 主攻与观察项都必须尊重用户拒绝：role=excluded 且 excludedUntil 未过期时拒绝。
 * 统一用服务端当前时间判断，不受调用方 at 影响，避免未来日期绕过。
 */
async function assertFactorsNotExcluded(
  db: Db,
  userId: string,
  factors: Array<LifestyleFactorCode | null>,
): Promise<void> {
  const targets = [...new Set(factors.filter((factor): factor is LifestyleFactorCode => factor !== null))]
  if (targets.length === 0) return
  const rows = await listLifestyleFactors(db, userId)
  const today = localDateKey(new Date())
  for (const factor of targets) {
    const row = rows.find((item) => item.factor === factor)
    if (!row || row.role !== 'excluded') continue
    if (row.excludedUntil === null || row.excludedUntil >= today) {
      throw invalidInput(`${factorLabel(factor)}已被用户拒绝，本季度不能指定为主攻或观察项`)
    }
  }
}

/**
 * 生成周计划（FR-LIFE-02）。
 *
 * 默认从因素选择读取主攻/观察项；首次生成能力级默认 1（门槛从低到高），
 * 同周已有计划时按幂等更新（内容一致不升 revision）。
 */
export async function generateLifestylePlan(
  db: Db,
  input: GeneratePlanInput,
): Promise<GeneratePlanResult> {
  assertUser(input.userId)
  const at = input.at ?? new Date()
  const requestedWeek = input.weekStart ?? localDateKey(at)
  const weekStart = mondayOf(requestedWeek)
  const normalized = weekStart !== requestedWeek

  const existing = await getLifestylePlan(db, input.userId, weekStart)
  if (existing?.status === 'ended') throw planEndedFrozen()

  const selection = await loadFactorSelection(db, input.userId)
  const primary =
    input.primaryFactor !== undefined ? input.primaryFactor : selection.primaryFactor
  assertFactor(primary)
  const observations = normalizeObservations(
    primary,
    input.observationFactors !== undefined
      ? input.observationFactors
      : selection.observationFactors,
  )
  await assertFactorsNotExcluded(db, input.userId, [primary, ...observations])

  const previous = existing ? null : await previousPlan(db, input.userId, weekStart)
  const previousCompletion =
    previous === null ? null : await completionOfPlan(db, input.userId, previous.weekStart, at)
  const previousRate = previousCompletion?.completionRate ?? null

  let abilityLevel: number | null =
    input.abilityLevel !== undefined ? input.abilityLevel : existing?.abilityLevel ?? previous?.abilityLevel ?? 1
  assertAbility(abilityLevel)

  let adjustment: GeneratePlanResult['adjustment'] = 'none'
  let limit = 3
  if (input.abilityLevel === undefined && !existing && previousRate !== null) {
    if (previousRate < 0.3) {
      abilityLevel = Math.max(1, (abilityLevel ?? 1) - 1)
      limit = 1
      adjustment = 'downgrade'
    } else if (previousRate >= 0.8) {
      const older = await previousPlan(db, input.userId, previous!.weekStart)
      const olderRate =
        older === null
          ? null
          : (await completionOfPlan(db, input.userId, older.weekStart, at))?.completionRate ?? null
      if (olderRate !== null && olderRate >= 0.8) {
        abilityLevel = Math.min(3, (abilityLevel ?? 1) + 1)
        adjustment = 'upgrade'
      } else {
        adjustment = 'maintain'
      }
    } else {
      adjustment = 'maintain'
    }
  }

  const lockedSource = existing
    ? (await loadLifestylePlanBundle(db, { userId: input.userId, weekStart }))?.currentTasks ?? []
    : (previous
        ? (await loadLifestylePlanBundle(db, { userId: input.userId, weekStart: previous.weekStart }))
            ?.currentTasks ?? []
        : [])
  const lockedInputs = lockedSource
    .filter((task) => task.locked && task.status !== 'retired')
    .map((task) => taskRowToInput(task, true))

  const generated =
    input.tasks !== undefined
      ? input.tasks
      : buildLibraryTasks(
          primary,
          observations,
          abilityLevel ?? 1,
          Math.min(limit, Math.max(0, 3 - lockedInputs.length)),
        )
  const tasks = mergeLockedTasks(generated, lockedInputs)

  const meta = {
    primaryFactor: primary,
    observationFactors: observations,
    abilityLevel,
  }
  const selectionReason = primary
    ? existing?.primaryFactor === primary && existing.selectionReason?.trim()
      ? existing.selectionReason
      : selection.primaryFactor === primary && selection.selectionReason?.trim()
        ? selection.selectionReason
        : defaultSelectionReason(primary)
    : null
  const parkedNote = primary ? PARKED_NOTE : selection.parkedNote ?? NO_PRIMARY_NOTE

  if (existing) {
    const current = await loadLifestylePlanBundle(db, { userId: input.userId, weekStart })
    if (current) {
      const same = planSignature(meta, tasks) === planSignature(
        {
          primaryFactor: current.plan.primaryFactor,
          observationFactors: current.plan.observationFactors,
          abilityLevel: current.plan.abilityLevel,
        },
        current.currentTasks.filter((task) => task.status !== 'retired'),
      )
      if (!same && (input.adjustmentReason === undefined || input.adjustmentReason === null || input.adjustmentReason.trim() === '')) {
        throw invalidInput('计划内容变更必须提供 adjustmentReason（为什么变）')
      }
    }
  }

  const planInput: LifestylePlanInput = {
    weekStart,
    status: existing ? undefined : 'active',
    primaryFactor: primary,
    observationFactors: observations,
    selectionReason,
    parkedNote,
    abilityLevel,
    adjustmentReason: input.adjustmentReason ?? (adjustment === 'downgrade'
      ? '上周完成率低于 30%，本周减到一件并降低难度'
      : adjustment === 'upgrade'
        ? '连续两周完成率达到 80%，本周提高一级难度'
        : null),
    tasks,
  }

  const saved = await saveLifestylePlan(db, input.userId, planInput)
  return {
    userId: input.userId,
    weekStart,
    weekStartNormalized: normalized,
    action: saved.action,
    plan: saved.plan,
    tasks: saved.tasks,
    currentTasks: saved.tasks,
    abilityLevel: saved.plan.abilityLevel,
    carriedLockedTaskKeys: lockedInputs.map((task) => task.taskKey),
    previousCompletionRate: previousRate,
    adjustment,
    copy: planCopy(saved.plan.status),
  }
}

/**
 * 调整周计划（FR-LIFE-12）。
 *
 * - 锁定任务自动显式带入；若带入后超过 3 个，抛 `task_limit_exceeded`，不产生新 revision；
 * - ended 计划拒绝任何内容/任务/状态变更；
 * - 仅状态变化走 `setLifestylePlanStatus`，不升 revision、不动任务。
 */
export async function adjustLifestylePlan(
  db: Db,
  input: AdjustPlanInput,
): Promise<AdjustPlanResult> {
  assertUser(input.userId)
  const bundle = await loadLifestylePlanBundle(db, {
    userId: input.userId,
    weekStart: input.weekStart,
  })
  if (!bundle) throw planNotFound()
  if (bundle.plan.status === 'ended') {
    const nextStatus = input.status
    const statusOnly =
      nextStatus !== undefined &&
      input.tasks === undefined &&
      input.primaryFactor === undefined &&
      input.observationFactors === undefined &&
      input.abilityLevel === undefined &&
      input.adjustmentReason === undefined
    if (statusOnly && nextStatus !== undefined) {
      const statusResult = await setPlanStatusService(db, {
        userId: input.userId,
        weekStart: input.weekStart,
        status: nextStatus,
        reason: input.statusReason,
      })
      return {
        action: statusResult.action,
        plan: statusResult.plan,
        tasks: bundle.currentTasks,
        currentTasks: bundle.currentTasks,
        carriedLockedTaskKeys: bundle.currentTasks
          .filter((task) => task.locked && task.status !== 'retired')
          .map((task) => task.taskKey),
        copy: planCopy(statusResult.plan.status),
      }
    }
    throw planEndedFrozen()
  }

  const current = bundle.plan
  const nextPrimary =
    input.primaryFactor !== undefined ? input.primaryFactor : current.primaryFactor
  assertFactor(nextPrimary)
  const nextObservations = normalizeObservations(
    nextPrimary,
    input.observationFactors !== undefined
      ? input.observationFactors
      : current.observationFactors,
  )
  await assertFactorsNotExcluded(db, input.userId, [nextPrimary, ...nextObservations])
  const nextAbility =
    input.abilityLevel !== undefined ? input.abilityLevel : current.abilityLevel
  assertAbility(nextAbility)

  const lockedInputs = bundle.currentTasks
    .filter((task) => task.locked && task.status !== 'retired')
    .map((task) => taskRowToInput(task, true))

  let nextTasks: LifestyleTaskInput[]
  if (input.tasks !== undefined) {
    nextTasks = mergeLockedTasks(input.tasks, lockedInputs)
  } else {
    const metaChanged =
      nextPrimary !== current.primaryFactor ||
      JSON.stringify([...nextObservations].sort()) !== JSON.stringify([...current.observationFactors].sort()) ||
      nextAbility !== current.abilityLevel
    if (metaChanged) {
      const generated = buildLibraryTasks(
        nextPrimary,
        nextObservations,
        nextAbility ?? 1,
        Math.max(0, 3 - lockedInputs.length),
      )
      nextTasks = mergeLockedTasks(generated, lockedInputs)
    } else {
      nextTasks = mergeLockedTasks(
        bundle.currentTasks.filter((task) => task.status !== 'retired').map((task) => taskRowToInput(task)),
        lockedInputs,
      )
    }
  }

  const nextMeta = {
    primaryFactor: nextPrimary,
    observationFactors: nextObservations,
    abilityLevel: nextAbility,
  }
  const contentChanged =
    planSignature(nextMeta, nextTasks) !== planSignature(
      {
        primaryFactor: current.primaryFactor,
        observationFactors: current.observationFactors,
        abilityLevel: current.abilityLevel,
      },
      bundle.currentTasks.filter((task) => task.status !== 'retired'),
    )

  if (!contentChanged && input.status !== undefined) {
    const statusResult = await setPlanStatusService(db, {
      userId: input.userId,
      weekStart: input.weekStart,
      status: input.status,
      reason: input.statusReason,
    })
    return {
      action: statusResult.action,
      plan: statusResult.plan,
      tasks: bundle.currentTasks,
      currentTasks: bundle.currentTasks,
      carriedLockedTaskKeys: lockedInputs.map((task) => task.taskKey),
      copy: planCopy(statusResult.plan.status),
    }
  }

  if (contentChanged && (input.adjustmentReason === undefined || input.adjustmentReason === null || input.adjustmentReason.trim() === '')) {
    throw invalidInput('计划内容变更必须提供 adjustmentReason（为什么变）')
  }

  const saved = await saveLifestylePlan(db, input.userId, {
    weekStart: input.weekStart,
    status: input.status ?? current.status,
    statusReason: input.statusReason,
    primaryFactor: nextPrimary,
    observationFactors: nextObservations,
    selectionReason: nextPrimary
      ? current.primaryFactor === nextPrimary && current.selectionReason
        ? current.selectionReason
        : defaultSelectionReason(nextPrimary)
      : null,
    parkedNote: nextPrimary ? PARKED_NOTE : current.parkedNote ?? NO_PRIMARY_NOTE,
    abilityLevel: nextAbility,
    adjustmentReason: input.adjustmentReason ?? null,
    tasks: nextTasks,
  })

  return {
    action: saved.action,
    plan: saved.plan,
    tasks: saved.tasks,
    currentTasks: saved.tasks,
    carriedLockedTaskKeys: lockedInputs.map((task) => task.taskKey),
    copy: planCopy(saved.plan.status),
  }
}

/** 计划状态迁移失败：非法迁移按 400；ended 冻结按 409，避免落到 500 */
function translatePlanStatusError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('非法状态迁移')) throw invalidInput(message)
  if (message.includes('已结束的计划已冻结')) throw planEndedFrozen()
  throw error
}

/** 只改计划状态（暂停/恢复/完成/结束）；ended 任何变更都拒绝 */
export async function setPlanStatusService(
  db: Db,
  input: {
    userId: string
    weekStart: string
    status: LifestylePlanStatus
    reason?: string | null
  },
): Promise<{ action: 'inserted' | 'updated' | 'unchanged'; plan: LifestylePlanRow; copy: string }> {
  assertUser(input.userId)
  const plan = await getLifestylePlan(db, input.userId, input.weekStart)
  if (!plan) throw planNotFound()
  if (plan.status === 'ended') {
    if (input.status !== 'ended') {
      throw invalidInput(`非法状态迁移：ended → ${input.status}（ended 为终态）`)
    }
    const same = input.reason === undefined || input.reason === plan.statusReason
    if (!same) throw planEndedFrozen()
  }
  try {
    const result = await setLifestylePlanStatus(db, input)
    // 恢复 active 后重置暂停恢复确认：下一次暂停到期末可以再次询问（FR-LIFE-06）
    if (result.action !== 'unchanged' && result.plan.status === 'active' && plan.status !== 'active') {
      await clearPauseResumeAcks(db, { userId: input.userId, planId: result.plan.id })
    }
    return { action: result.action, plan: result.plan, copy: planCopy(result.plan.status) }
  } catch (error) {
    translatePlanStatusError(error)
  }
}

/**
 * 微任务状态/锁定变更（FR-LIFE-03/12）。
 *
 * BE-07 决策：ended 计划的任务级变更也冻结。依据 DATA-03 §4.1「ended 同时冻结内容：
 * 任何内容/状态/原因变更都拒绝」——任务状态与 locked 属于计划内容，服务层比数据层更严格。
 */
export async function setTaskStatusService(
  db: Db,
  input: { userId: string; taskId: number; status: LifestyleTaskStatus; locked?: boolean },
): Promise<{ action: 'updated' | 'unchanged'; task: LifestyleTaskRow; planStatus: LifestylePlanStatus }> {
  assertUser(input.userId)
  if (!Number.isInteger(input.taskId) || input.taskId <= 0) {
    throw invalidInput(`taskId 非法：${input.taskId}`)
  }
  const rows = await db
    .select()
    .from(lifestyleTasks)
    .where(and(eq(lifestyleTasks.id, input.taskId), eq(lifestyleTasks.userId, input.userId)))
    .limit(1)
  if (rows.length === 0) throw taskNotFound()
  const task = rows[0]!
  const planRows = await db
    .select({ status: lifestylePlans.status })
    .from(lifestylePlans)
    .where(eq(lifestylePlans.id, task.planId))
    .limit(1)
  const planStatus = planRows[0]?.status
  if (planStatus === undefined) throw planNotFound()
  if (planStatus === 'ended') throw planEndedFrozen()

  try {
    const result = await setLifestyleTaskStatus(db, input)
    return { ...result, planStatus }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('非法状态迁移') || message.includes('微任务不存在')) {
      throw invalidInput(message)
    }
    throw error
  }
}

export interface RestorePlanInput {
  userId: string
  weekStart: string
  /** 目标 revision；缺省恢复上一版 */
  targetRevision?: number
}

export interface RestorePlanResult {
  userId: string
  weekStart: string
  /** 实际恢复到的版本 */
  targetRevision: number
  action: 'inserted' | 'updated' | 'unchanged'
  plan: LifestylePlanRow
  tasks: LifestyleTaskRow[]
  currentTasks: LifestyleTaskRow[]
  carriedLockedTaskKeys: string[]
  copy: string
}

/**
 * 恢复计划版本（FR-LIFE-12/14）。
 *
 * - 缺省恢复上一版（`previous_snapshot`），显式 `targetRevision` 从 `revision_history` 取；
 * - `ended` 计划 409（冻结）；版本不存在或不是历史版本 400；
 * - 恢复后仍是新 revision，且必须满足 ≤3（当前 locked 任务显式带入，带入后超限 400）。
 */
export async function restorePlanService(
  db: Db,
  input: RestorePlanInput,
): Promise<RestorePlanResult> {
  assertUser(input.userId)
  if (
    input.targetRevision !== undefined &&
    (!Number.isInteger(input.targetRevision) || input.targetRevision <= 0)
  ) {
    throw invalidInput(`targetRevision 必须是正整数：${input.targetRevision}`)
  }
  const bundle = await loadLifestylePlanBundle(db, {
    userId: input.userId,
    weekStart: input.weekStart,
  })
  if (!bundle) throw planNotFound()
  if (bundle.plan.status === 'ended') throw planEndedFrozen()

  const targetRevision = input.targetRevision ?? bundle.plan.previousSnapshot?.revision ?? null
  if (targetRevision === null) throw invalidInput('没有可恢复的上一版本')
  if (targetRevision >= bundle.plan.revision) {
    throw invalidInput(`revision 不存在：${targetRevision}（当前 revision 为 ${bundle.plan.revision}）`)
  }
  const known =
    bundle.plan.revisionHistory.some((item) => item.revision === targetRevision) ||
    bundle.plan.previousSnapshot?.revision === targetRevision
  if (!known) throw invalidInput(`revision 不存在：${targetRevision}`)

  const targetTasks = bundle.tasks.filter((task) => task.planRevision === targetRevision)
  const targetKeys = new Set(targetTasks.map((task) => task.taskKey))
  const lockedNow = bundle.currentTasks.filter(
    (task) => task.locked && task.status !== 'retired',
  )
  const carriedLocked = lockedNow.filter((task) => !targetKeys.has(task.taskKey))
  if (targetTasks.length + carriedLocked.length > 3) {
    throw taskLimitExceeded(targetTasks.length + carriedLocked.length)
  }

  try {
    const saved = await restoreLifestylePlanRevision(db, {
      userId: input.userId,
      weekStart: input.weekStart,
      targetRevision,
    })
    return {
      userId: input.userId,
      weekStart: saved.plan.weekStart,
      targetRevision,
      action: saved.action,
      plan: saved.plan,
      tasks: saved.tasks,
      currentTasks: saved.tasks,
      carriedLockedTaskKeys: saved.tasks
        .filter((task) => task.locked && !targetKeys.has(task.taskKey))
        .map((task) => task.taskKey),
      copy: planCopy(saved.plan.status),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('不能超过 3 个')) throw taskLimitExceeded(targetTasks.length + carriedLocked.length)
    if (message.includes('revision 不存在') || message.includes('没有可恢复')) throw invalidInput(message)
    if (message.includes('已结束的计划')) throw planEndedFrozen()
    throw error
  }
}

/** 当前周没有计划时返回 null；用于提示与页面回显 */
export async function loadCurrentPlanView(
  db: Db,
  input: { userId: string; at?: Date },
): Promise<PlanView | null> {
  const weekStart = mondayOf(localDateKey(input.at ?? new Date()))
  return loadPlanView(db, { userId: input.userId, weekStart, at: input.at })
}
