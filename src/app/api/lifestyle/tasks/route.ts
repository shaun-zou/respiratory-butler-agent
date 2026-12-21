/**
 * 生活方式微任务接口（BE-07；FR-LIFE-03/12；AC-19）。
 *
 * GET   /api/lifestyle/tasks?weekStart=...  读取当前周微任务与状态
 * PATCH /api/lifestyle/tasks                修改微任务状态 / 用户锁定
 *
 * 口径：ended 计划的任务级变更也冻结（BE-07 决策，依据 DATA-03 §4.1「任何内容变更都拒绝」）；
 * 锁定只表示用户手动锁定，不改动计划 revision。初始化统一走 `getSeededRuntimeDb()`。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import { LIFESTYLE_TASK_STATUSES, type LifestyleTaskStatus } from '@/lib/db/schema'
import {
  loadCurrentPlanView,
  loadPlanView,
  setTaskStatusService,
} from '@/lib/lifestyle/plan-service'
import { resolveNow } from '@/lib/ui/clock'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const STATUS_VALUES = LIFESTYLE_TASK_STATUSES as unknown as [LifestyleTaskStatus, ...LifestyleTaskStatus[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  at: z.string().datetime({ offset: true }).optional(),
})

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  taskId: z.number().int().positive(),
  status: z.enum(STATUS_VALUES),
  locked: z.boolean().optional(),
})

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
    if (q.weekStart && !view) {
      return NextResponse.json({ error: 'plan_not_found' }, { status: 404 })
    }
    return NextResponse.json({
      userId,
      at: at.toISOString(),
      weekStart: view?.plan.weekStart ?? null,
      planStatus: view?.plan.status ?? null,
      tasks: view?.currentTasks ?? [],
      lockedTaskKeys: view?.lockedTaskKeys ?? [],
      lockedNote: view?.lockedNote ?? null,
      isPlaceholder: true,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}

export async function PATCH(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues }, { status: 400 })
  }
  const body = parsed.data
  const userId = body.userId ?? SEED_USER_ID

  try {
    const { db } = await getSeededRuntimeDb()
    const result = await setTaskStatusService(db, {
      userId,
      taskId: body.taskId,
      status: body.status,
      locked: body.locked,
    })
    return NextResponse.json({ userId, ...result, isPlaceholder: true })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
