/**
 * BE-07：三态打卡、即时反馈与断签挫败保护（FR-LIFE-04/05/06）。
 *
 * - 打卡只有「是 / 没做到 / 换了个做法」三态，不评分、不排名、不做负向激励；
 * - 反馈最多 2 句：有设备数据才提一致性，无设备数据只说「已记录」并说明下次可对比；
 * - 断签只做一次低压询问，三个选项平级，不展示历史完成率对比，不指责；
 * - ended 计划冻结：不再接受新的打卡（与计划内容冻结同一口径）。
 */

import { and, eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import {
  lifestylePlans,
  lifestyleTasks,
  type LifestyleCheckinEvidence,
  type LifestyleCheckinStatus,
  type LifestylePlanStatus,
} from '@/lib/db/schema'
import {
  recordLifestyleCheckin,
  type LifestyleCheckinAction,
  type LifestyleCheckinRow,
} from '@/lib/lifestyle/checkins'
import { localDateKey, diffDays } from '@/lib/lifestyle/calendar'
import {
  INTERRUPTION_OPTIONS,
  buildCheckinFeedback,
  interruptionCopy,
  sentenceCount,
} from '@/lib/lifestyle/copy'
import { invalidInput, planEndedFrozen, planNotFound, taskNotFound } from '@/lib/lifestyle/errors'
import { loadLifestylePlanBundle } from '@/lib/lifestyle/plans'

// 数据层枚举名在 schema 中是 LifestyleCheckinEvidence，这里用短别名避免与状态混淆
type CheckinEvidence = LifestyleCheckinEvidence

export interface CheckinServiceInput {
  userId: string
  taskId: number
  /** 本地日；缺省按 at 的本地日 */
  checkinDate?: string
  at?: Date
  status: LifestyleCheckinStatus
  note?: string | null
  evidenceStatus?: CheckinEvidence | null
  /** 调用方是否拿到设备数据；false 时强制 no_device_data，反馈只说「已记录」 */
  hasDeviceData?: boolean
}

export interface CheckinServiceResult {
  action: LifestyleCheckinAction
  checkin: LifestyleCheckinRow
  feedback: string
  planStatus: LifestylePlanStatus
  copy: string
  /** 反馈句数（验收 ≤2 句） */
  feedbackSentences: number
}

function assertUser(userId: string): void {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw invalidInput('userId 不能为空')
  }
}

/**
 * 打卡并生成即时反馈（FR-LIFE-04）。
 *
 * 同一任务同一天重复提交同内容由数据层返回 `unchanged`；改状态视为当天更正，
 * 保留首次 `created_at`、只更新 `updated_at`（DATA-03 §4.3）。
 */
export async function checkinLifestyleTask(
  db: Db,
  input: CheckinServiceInput,
): Promise<CheckinServiceResult> {
  assertUser(input.userId)
  if (!Number.isInteger(input.taskId) || input.taskId <= 0) {
    throw invalidInput(`taskId 非法：${input.taskId}`)
  }
  const at = input.at ?? new Date()
  const checkinDate = input.checkinDate ?? localDateKey(at)

  const taskRows = await db
    .select()
    .from(lifestyleTasks)
    .where(and(eq(lifestyleTasks.id, input.taskId), eq(lifestyleTasks.userId, input.userId)))
    .limit(1)
  if (taskRows.length === 0) throw taskNotFound()
  const task = taskRows[0]!
  if (task.status === 'retired') {
    throw invalidInput('已归档的微任务不能再打卡，请使用当前版本的微任务')
  }

  const planRows = await db
    .select({ status: lifestylePlans.status })
    .from(lifestylePlans)
    .where(eq(lifestylePlans.id, task.planId))
    .limit(1)
  const planStatus = planRows[0]?.status
  if (planStatus === undefined) throw planNotFound()
  if (planStatus === 'ended') throw planEndedFrozen()

  const evidenceStatus: CheckinEvidence | null =
    input.hasDeviceData === false ? 'no_device_data' : input.evidenceStatus ?? null
  const feedback = buildCheckinFeedback(input.status, evidenceStatus)

  const result = await recordLifestyleCheckin(db, {
    userId: input.userId,
    taskId: input.taskId,
    checkinDate,
    status: input.status,
    note: input.note ?? null,
    evidenceStatus,
    feedback,
  })

  return {
    action: result.action,
    checkin: result.checkin,
    feedback,
    planStatus,
    copy: input.status === 'not_done'
      ? '已记录今天的实际情况；明天可以试试更小的版本。'
      : '已记录，可在计划卡里随时更正今天的打卡。',
    feedbackSentences: sentenceCount(feedback),
  }
}

export interface EngagementAssessment {
  userId: string
  /** 最近一个未结束计划的周起始日；没有计划为 null */
  weekStart: string | null
  planStatus: LifestylePlanStatus | null
  /** 最近一次打卡日；没有打卡为 null（不写 0） */
  lastCheckinDate: string | null
  /** 最近活动来源：checkin / plan_started；无计划为 null */
  lastActivitySource: 'checkin' | 'plan_started' | null
  /** 距最近一次打卡/计划开始的天数；无计划为 null */
  daysWithoutCheckin: number | null
  /** FR-LIFE-06：连续 ≥3 天无打卡 */
  interrupted: boolean
  /** 7 天未进入本模块 */
  moduleIdle: boolean
  /** 仅中断/闲置时给出低压询问；其余为 null */
  copy: string | null
  options: Array<{ key: string; label: string }>
  /** 明确不展示历史完成率对比（FR-LIFE-06） */
  historicalCompletionRateShown: false
}

/**
 * 断签与挫败保护评估（FR-LIFE-06）。
 *
 * 只基于「最近打卡日」计算天数，不计算完成率、不展示排名或历史对比；
 * 计划暂停时不再发催办文案，只保留期末一次恢复询问的口径。
 */
export async function assessLifestyleEngagement(
  db: Db,
  input: { userId: string; at?: Date },
): Promise<EngagementAssessment> {
  assertUser(input.userId)
  const at = input.at ?? new Date()
  const today = localDateKey(at)

  const plans = await db
    .select()
    .from(lifestylePlans)
    .where(eq(lifestylePlans.userId, input.userId))
    .orderBy(lifestylePlans.weekStart)

  const latest = [...plans].reverse().find((plan) => plan.status !== 'ended') ?? null
  if (!latest) {
    return {
      userId: input.userId,
      weekStart: null,
      planStatus: null,
      lastCheckinDate: null,
      lastActivitySource: null,
      daysWithoutCheckin: null,
      interrupted: false,
      moduleIdle: false,
      copy: null,
      options: [],
      historicalCompletionRateShown: false,
    }
  }

  const bundle = await loadLifestylePlanBundle(db, {
    userId: input.userId,
    weekStart: latest.weekStart,
  })
  const checkinDates = (bundle?.checkins ?? []).map((row) => row.checkinDate).sort()
  const lastCheckinDate = checkinDates.length > 0 ? checkinDates[checkinDates.length - 1]! : null
  const lastActivity = lastCheckinDate ?? localDateKey(latest.startedAt)
  const daysWithoutCheckin = Math.max(0, diffDays(lastActivity, today))

  if (latest.status !== 'active') {
    // 断签询问只针对 active 计划；暂停/完成/结束不再返回催办或暂停文案，避免每次 GET 重复。
    return {
      userId: input.userId,
      weekStart: latest.weekStart,
      planStatus: latest.status,
      lastCheckinDate,
      lastActivitySource: lastCheckinDate ? 'checkin' : 'plan_started',
      daysWithoutCheckin,
      interrupted: false,
      moduleIdle: false,
      copy: null,
      options: [],
      historicalCompletionRateShown: false,
    }
  }

  const interrupted = daysWithoutCheckin >= 3
  const moduleIdle = daysWithoutCheckin >= 7
  return {
    userId: input.userId,
    weekStart: latest.weekStart,
    planStatus: latest.status,
    lastCheckinDate,
    lastActivitySource: lastCheckinDate ? 'checkin' : 'plan_started',
    daysWithoutCheckin,
    interrupted,
    moduleIdle,
    copy: interrupted || moduleIdle ? interruptionCopy() : null,
    options: interrupted || moduleIdle ? INTERRUPTION_OPTIONS.map((item) => ({ ...item })) : [],
    historicalCompletionRateShown: false,
  }
}

/** 读取某周打卡记录（回放用；只读，不生成反馈） */
export async function listCheckinsForWeek(
  db: Db,
  input: { userId: string; weekStart: string },
): Promise<LifestyleCheckinRow[]> {
  assertUser(input.userId)
  const bundle = await loadLifestylePlanBundle(db, input)
  return bundle?.checkins ?? []
}
