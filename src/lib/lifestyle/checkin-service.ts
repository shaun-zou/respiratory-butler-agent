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
  type LifestyleAckKind,
  type LifestyleCheckinEvidence,
  type LifestyleCheckinStatus,
  type LifestylePlanStatus,
} from '@/lib/db/schema'
import {
  recordLifestyleCheckin,
  type LifestyleCheckinAction,
  type LifestyleCheckinRow,
} from '@/lib/lifestyle/checkins'
import { addDays, localDateKey, diffDays } from '@/lib/lifestyle/calendar'
import {
  INTERRUPTION_OPTIONS,
  PAUSE_RESUME_OPTIONS,
  buildCheckinFeedback,
  interruptionCopy,
  pauseResumeCopy,
  sentenceCount,
} from '@/lib/lifestyle/copy'
import { invalidInput, planEndedFrozen, planNotFound, taskNotFound } from '@/lib/lifestyle/errors'
import { getLifestylePlan, listLifestylePlans, loadLifestylePlanBundle, type LifestylePlanRow } from '@/lib/lifestyle/plans'
import {
  engagementAckKey,
  hasEngagementAck,
  recordEngagementAck,
} from '@/lib/lifestyle/engagement-ack'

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

/** 询问类型：断签低压 / 暂停期末恢复 */
export type EngagementPromptKind = 'interruption' | 'pause_resume'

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
  /** 当前应展示的询问；无询问为 null */
  promptKind: EngagementPromptKind | null
  /** 询问的确认标识；FE 原样回传给 `POST /api/lifestyle/plans action=ack` */
  ackKey: string | null
  /** 该询问是否已在服务端确认：确认后 copy/options 为空，不再重复 */
  acknowledged: boolean
  /** 仅未确认时给出低压询问；其余为 null */
  copy: string | null
  options: Array<{ key: string; label: string }>
  /** 明确不展示历史完成率对比（FR-LIFE-06） */
  historicalCompletionRateShown: false
}

/** 暂停计划「期末」：所在周周日（weekStart + 6），当天及之后才算到期 */
export function pauseResumeDue(weekStart: string, today: string): boolean {
  return today >= addDays(weekStart, 6)
}

interface EngagementFacts {
  lastCheckinDate: string | null
  daysWithoutCheckin: number
  interrupted: boolean
  moduleIdle: boolean
}

async function loadEngagementFacts(
  db: Db,
  plan: LifestylePlanRow,
  at: Date,
): Promise<EngagementFacts> {
  const bundle = await loadLifestylePlanBundle(db, {
    userId: plan.userId,
    weekStart: plan.weekStart,
  })
  const checkinDates = (bundle?.checkins ?? []).map((row) => row.checkinDate).sort()
  const lastCheckinDate = checkinDates.length > 0 ? checkinDates[checkinDates.length - 1]! : null
  const lastActivity = lastCheckinDate ?? localDateKey(plan.startedAt)
  const daysWithoutCheckin = Math.max(0, diffDays(lastActivity, localDateKey(at)))
  return {
    lastCheckinDate,
    daysWithoutCheckin,
    interrupted: daysWithoutCheckin >= 3,
    moduleIdle: daysWithoutCheckin >= 7,
  }
}

/**
 * 断签与挫败保护评估（FR-LIFE-06）。
 *
 * 只基于「最近打卡日」计算天数，不计算完成率、不展示排名或历史对比。
 * 两种询问都由服务端留痕控制，不依赖 FE 本地状态：
 * - active 计划连续 ≥3 天无打卡：断签低压询问；用户选「这次先不做」确认后，本 revision 不再返回；
 * - paused 计划到期末（周日）：只给一次恢复询问；确认后不再重复，恢复 active 时重置。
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
      promptKind: null,
      ackKey: null,
      acknowledged: false,
      copy: null,
      options: [],
      historicalCompletionRateShown: false,
    }
  }

  const facts = await loadEngagementFacts(db, latest, at)
  const base = {
    userId: input.userId,
    weekStart: latest.weekStart,
    planStatus: latest.status as LifestylePlanStatus,
    lastCheckinDate: facts.lastCheckinDate,
    lastActivitySource: (facts.lastCheckinDate ? 'checkin' : 'plan_started') as
      | 'checkin'
      | 'plan_started',
    daysWithoutCheckin: facts.daysWithoutCheckin,
  }

  if (latest.status === 'active' && (facts.interrupted || facts.moduleIdle)) {
    const ackKey = engagementAckKey(latest.id, latest.revision, 'interruption_skip')
    const acknowledged = await hasEngagementAck(db, {
      userId: input.userId,
      planId: latest.id,
      planRevision: latest.revision,
      kind: 'interruption_skip',
    })
    return {
      ...base,
      interrupted: facts.interrupted,
      moduleIdle: facts.moduleIdle,
      promptKind: 'interruption',
      ackKey,
      acknowledged,
      copy: acknowledged ? null : interruptionCopy(),
      options: acknowledged ? [] : INTERRUPTION_OPTIONS.map((item) => ({ ...item })),
      historicalCompletionRateShown: false,
    }
  }

  if (latest.status === 'paused' && pauseResumeDue(latest.weekStart, today)) {
    const ackKey = engagementAckKey(latest.id, latest.revision, 'pause_resume')
    const acknowledged = await hasEngagementAck(db, {
      userId: input.userId,
      planId: latest.id,
      planRevision: latest.revision,
      kind: 'pause_resume',
    })
    return {
      ...base,
      interrupted: false,
      moduleIdle: false,
      promptKind: 'pause_resume',
      ackKey,
      acknowledged,
      copy: acknowledged ? null : pauseResumeCopy(),
      options: acknowledged ? [] : PAUSE_RESUME_OPTIONS.map((item) => ({ ...item })),
      historicalCompletionRateShown: false,
    }
  }

  // completed / ended，或 paused 尚未到期末：不催办、不重复暂停文案
  return {
    ...base,
    interrupted: false,
    moduleIdle: false,
    promptKind: null,
    ackKey: null,
    acknowledged: false,
    copy: null,
    options: [],
    historicalCompletionRateShown: false,
  }
}

export interface AckEngagementInput {
  userId: string
  /** 指定周；缺省取最近一个未结束计划 */
  weekStart?: string
  kind: LifestyleAckKind
  /** FE 回显的标识；与当前版本不一致时 400，避免旧确认套到新版本 */
  ackKey?: string | null
  at?: Date
}

export interface AckEngagementResult {
  action: 'inserted' | 'unchanged'
  ackKey: string
  kind: LifestyleAckKind
  planId: number
  planRevision: number
  planStatus: LifestylePlanStatus
  acknowledgedAt: Date
}

/**
 * 记录用户对询问的处理（FR-LIFE-06）。
 *
 * - `interruption_skip`：仅 active 且当前确实触发断签低压询问时可确认；
 * - `pause_resume`：仅 paused 且已到期末时可确认；
 * - 重复确认幂等 unchanged；并发同键只落 1 行。
 */
export async function acknowledgeLifestyleEngagement(
  db: Db,
  input: AckEngagementInput,
): Promise<AckEngagementResult> {
  assertUser(input.userId)
  const at = input.at ?? new Date()
  const plan = input.weekStart
    ? await getLifestylePlan(db, input.userId, input.weekStart)
    : ((await listLifestylePlans(db, input.userId)).find((row) => row.status !== 'ended') ?? null)
  if (!plan) throw planNotFound()

  if (input.kind === 'interruption_skip') {
    if (plan.status !== 'active') {
      throw invalidInput('当前计划不在进行中，没有断签询问需要确认')
    }
    const facts = await loadEngagementFacts(db, plan, at)
    if (!facts.interrupted && !facts.moduleIdle) {
      throw invalidInput('当前没有断签询问需要确认')
    }
  } else {
    if (plan.status !== 'paused') {
      throw invalidInput('当前计划不在暂停中，没有恢复询问需要确认')
    }
    if (!pauseResumeDue(plan.weekStart, localDateKey(at))) {
      throw invalidInput('暂停计划尚未到期末，没有恢复询问需要确认')
    }
  }

  const expectedKey = engagementAckKey(plan.id, plan.revision, input.kind)
  if (input.ackKey !== undefined && input.ackKey !== null && input.ackKey !== expectedKey) {
    throw invalidInput('ackKey 与当前计划版本不一致，请刷新后重试')
  }

  const result = await recordEngagementAck(db, {
    userId: input.userId,
    planId: plan.id,
    planRevision: plan.revision,
    kind: input.kind,
  })
  return {
    action: result.action,
    ackKey: result.ack.ackKey,
    kind: result.ack.kind,
    planId: result.ack.planId,
    planRevision: result.ack.planRevision,
    planStatus: plan.status,
    acknowledgedAt: result.ack.createdAt,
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
