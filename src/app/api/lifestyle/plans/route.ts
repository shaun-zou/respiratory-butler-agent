/**
 * 生活方式周计划接口（BE-07；FR-LIFE-02/03/12/14；AC-19）。
 *
 * GET  /api/lifestyle/plans  读取指定周或当前周计划（任务、打卡、完成率、锁定任务）
 * POST /api/lifestyle/plans  生成 / 调整 / 改状态 / 恢复版本 / 确认询问
 *   - action=generate：按因素选择生成周计划（周一归一，≤3 微任务）
 *   - action=adjust：内容调整（locked 任务自动显式带入；超过 3 个拒绝改版）
 *   - action=status：暂停 / 恢复 / 完成 / 结束（ended 后内容与任务冻结）
 *   - action=restore：恢复上一版或指定 targetRevision（ended 409；版本不存在 400）
 *   - action=ack：确认断签「这次先不做」或暂停期末恢复询问（服务端留痕，幂等）
 *
 * 口径：计划 ≤3 微任务强校验；完成率缺失为 null，不写 0；不承诺疗效、不做诊断。
 * 初始化统一走 `getSeededRuntimeDb()`；0013 只新增 ack 表与 revision_history 列。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  LIFESTYLE_ACK_KINDS,
  LIFESTYLE_FACTOR_CODES,
  LIFESTYLE_PLAN_STATUSES,
  LIFESTYLE_TASK_STATUSES,
  LIFESTYLE_TIME_ANCHORS,
  type LifestyleAckKind,
  type LifestyleFactorCode,
  type LifestylePlanStatus,
  type LifestyleTaskStatus,
  type LifestyleTimeAnchor,
} from '@/lib/db/schema'
import { listLifestylePlans } from '@/lib/lifestyle/plans'
import {
  adjustLifestylePlan,
  generateLifestylePlan,
  loadCurrentPlanView,
  loadPlanView,
  restorePlanService,
  setPlanStatusService,
} from '@/lib/lifestyle/plan-service'
import { acknowledgeLifestyleEngagement } from '@/lib/lifestyle/checkin-service'
import { LIFESTYLE_GENERAL_NOTE } from '@/lib/lifestyle/copy'
import { resolveNow } from '@/lib/ui/clock'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const FACTOR_VALUES = LIFESTYLE_FACTOR_CODES as unknown as [LifestyleFactorCode, ...LifestyleFactorCode[]]
const PLAN_STATUS_VALUES = LIFESTYLE_PLAN_STATUSES as unknown as [LifestylePlanStatus, ...LifestylePlanStatus[]]
const ACK_VALUES = LIFESTYLE_ACK_KINDS as unknown as [LifestyleAckKind, ...LifestyleAckKind[]]
const TASK_STATUS_VALUES = LIFESTYLE_TASK_STATUSES as unknown as [LifestyleTaskStatus, ...LifestyleTaskStatus[]]
const ANCHOR_VALUES = LIFESTYLE_TIME_ANCHORS as unknown as [LifestyleTimeAnchor, ...LifestyleTimeAnchor[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  at: z.string().datetime({ offset: true }).optional(),
})

const TaskItem = z.object({
  taskKey: z.string().min(1).max(80),
  factor: z.enum(FACTOR_VALUES),
  actionText: z.string().min(1).max(240),
  abilityLevel: z.number().int().min(1).max(3).nullish(),
  estimatedMinutes: z.number().int().positive().nullish(),
  timeAnchor: z.enum(ANCHOR_VALUES).nullish(),
  completionStandard: z.string().max(240).nullish(),
  fallbackAction: z.string().max(240).nullish(),
  requiresItems: z.boolean().nullish(),
  itemType: z.string().max(80).nullish(),
  libraryTaskKey: z.string().max(80).nullish(),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  locked: z.boolean().optional(),
})

const Generate = z.object({
  action: z.literal('generate'),
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  at: z.string().datetime({ offset: true }).optional(),
  primaryFactor: z.enum(FACTOR_VALUES).nullish(),
  observationFactors: z.array(z.enum(FACTOR_VALUES)).max(2).optional(),
  abilityLevel: z.number().int().min(1).max(3).nullish(),
  tasks: z.array(TaskItem).optional(),
  adjustmentReason: z.string().max(240).nullish(),
})

const Adjust = z.object({
  action: z.literal('adjust'),
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  primaryFactor: z.enum(FACTOR_VALUES).nullish(),
  observationFactors: z.array(z.enum(FACTOR_VALUES)).max(2).optional(),
  abilityLevel: z.number().int().min(1).max(3).nullish(),
  tasks: z.array(TaskItem).optional(),
  adjustmentReason: z.string().max(240).nullish(),
  status: z.enum(PLAN_STATUS_VALUES).optional(),
  statusReason: z.string().max(240).nullish(),
})

const Status = z.object({
  action: z.literal('status'),
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  status: z.enum(PLAN_STATUS_VALUES),
  reason: z.string().max(240).nullish(),
})

const Restore = z.object({
  action: z.literal('restore'),
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** 缺省恢复上一版 */
  targetRevision: z.number().int().positive().optional(),
})

const Ack = z.object({
  action: z.literal('ack'),
  userId: z.string().min(1).max(120).optional(),
  /** 缺省取最近一个未结束计划 */
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  kind: z.enum(ACK_VALUES),
  /** FE 回显的标识；与当前版本不一致时 400 */
  ackKey: z.string().min(1).max(120).nullish(),
})

const Body = z.discriminatedUnion('action', [Generate, Adjust, Status, Restore, Ack])

export async function GET(req: Request) {
  const url = new URL(req.url)
  const parsed = Query.safeParse(Object.fromEntries(url.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const q = parsed.data
  const userId = q.userId ?? SEED_USER_ID
  const at = resolveNow(q.at)

  try {
    const { db } = await getSeededRuntimeDb()
    const view = q.weekStart
      ? await loadPlanView(db, { userId, weekStart: q.weekStart, at })
      : await loadCurrentPlanView(db, { userId, at })
    const plans = await listLifestylePlans(db, userId)
    if (q.weekStart && !view) {
      return NextResponse.json({ error: 'plan_not_found' }, { status: 404 })
    }
    return NextResponse.json({
      userId,
      at: at.toISOString(),
      weekStart: view?.plan.weekStart ?? q.weekStart ?? null,
      view,
      plans: plans.map((plan) => ({
        id: plan.id,
        weekStart: plan.weekStart,
        status: plan.status,
        statusReason: plan.statusReason,
        primaryFactor: plan.primaryFactor,
        observationFactors: plan.observationFactors,
        revision: plan.revision,
        taskCount: plan.taskCount,
        abilityLevel: plan.abilityLevel,
        // 可恢复版本：历史 revision 快照 + 当前版本（升序，去重）
        revisions: [...plan.revisionHistory.map((item) => item.revision), plan.revision]
          .filter((value, index, all) => all.indexOf(value) === index)
          .sort((a, b) => a - b),
        updatedAt: plan.updatedAt.toISOString(),
      })),
      isPlaceholder: true,
      note: `${LIFESTYLE_GENERAL_NOTE} 完成率无数据时为 null，不写 0。`,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const body = parsed.data
  const userId = body.userId ?? SEED_USER_ID
  const at = body.action === 'generate' ? resolveNow(body.at) : resolveNow(undefined)

  try {
    const { db } = await getSeededRuntimeDb()

    if (body.action === 'ack') {
      const result = await acknowledgeLifestyleEngagement(db, {
        userId,
        weekStart: body.weekStart,
        kind: body.kind,
        ackKey: body.ackKey,
        at,
      })
      return NextResponse.json({ userId, ...result, isPlaceholder: true })
    }

    if (body.action === 'restore') {
      const result = await restorePlanService(db, {
        userId,
        weekStart: body.weekStart,
        targetRevision: body.targetRevision,
      })
      return NextResponse.json({ ...result, isPlaceholder: true })
    }

    if (body.action === 'status') {
      const result = await setPlanStatusService(db, {
        userId,
        weekStart: body.weekStart,
        status: body.status,
        reason: body.reason,
      })
      return NextResponse.json({ userId, ...result, isPlaceholder: true })
    }

    if (body.action === 'generate') {
      const result = await generateLifestylePlan(db, {
        userId,
        weekStart: body.weekStart,
        at,
        primaryFactor: body.primaryFactor,
        observationFactors: body.observationFactors,
        abilityLevel: body.abilityLevel,
        tasks: body.tasks,
        adjustmentReason: body.adjustmentReason,
      })
      return NextResponse.json({ ...result, isPlaceholder: true })
    }

    const result = await adjustLifestylePlan(db, {
      userId,
      weekStart: body.weekStart,
      primaryFactor: body.primaryFactor,
      observationFactors: body.observationFactors,
      abilityLevel: body.abilityLevel,
      tasks: body.tasks,
      adjustmentReason: body.adjustmentReason,
      status: body.status,
      statusReason: body.statusReason,
    })
    return NextResponse.json({ userId, ...result, isPlaceholder: true })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
