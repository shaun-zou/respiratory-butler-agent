/**
 * 生活方式打卡接口（BE-07；FR-LIFE-04/05/06；AC-19）。
 *
 * POST /api/lifestyle/checkins  三态打卡并返回即时反馈（≤2 句）
 * GET  /api/lifestyle/checkins  读取一周打卡与断签/暂停期末询问
 *   - engagement 在既有字段外增加 `promptKind` / `ackKey` / `acknowledged`；
 *   - 确认走 `POST /api/lifestyle/plans action=ack`，确认后不再重复询问（0013 服务端留痕）。
 *
 * 口径：是 / 没做到 / 换了个做法三态；同任务同日幂等，改状态视为当天更正；
 * 无设备数据只回「已记录」；断签不指责、不展示历史完成率对比；ended 计划冻结不再接受打卡。
 * 初始化统一走 `getSeededRuntimeDb()`。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  LIFESTYLE_CHECKIN_EVIDENCE,
  LIFESTYLE_CHECKIN_STATUSES,
  type LifestyleCheckinEvidence,
  type LifestyleCheckinStatus,
} from '@/lib/db/schema'
import {
  assessLifestyleEngagement,
  checkinLifestyleTask,
  listCheckinsForWeek,
} from '@/lib/lifestyle/checkin-service'
import { loadCurrentPlanView } from '@/lib/lifestyle/plan-service'
import { localDateKey, mondayOf } from '@/lib/lifestyle/calendar'
import { resolveNow } from '@/lib/ui/clock'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const STATUS_VALUES = LIFESTYLE_CHECKIN_STATUSES as unknown as [LifestyleCheckinStatus, ...LifestyleCheckinStatus[]]
const EVIDENCE_VALUES = LIFESTYLE_CHECKIN_EVIDENCE as unknown as [LifestyleCheckinEvidence, ...LifestyleCheckinEvidence[]]

const Query = z.object({
  userId: z.string().min(1).max(120).optional(),
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  at: z.string().datetime({ offset: true }).optional(),
})

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  taskId: z.number().int().positive(),
  checkinDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  at: z.string().datetime({ offset: true }).optional(),
  status: z.enum(STATUS_VALUES),
  note: z.string().max(240).nullish(),
  evidenceStatus: z.enum(EVIDENCE_VALUES).nullish(),
  /** 调用方是否拿到设备数据；false 时强制 no_device_data */
  hasDeviceData: z.boolean().optional(),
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
  const weekStart = q.weekStart ?? mondayOf(localDateKey(at))

  try {
    const { db } = await getSeededRuntimeDb()
    const checkins = await listCheckinsForWeek(db, { userId, weekStart })
    const view = await loadCurrentPlanView(db, { userId, at })
    const engagement = await assessLifestyleEngagement(db, { userId, at })
    return NextResponse.json({
      userId,
      at: at.toISOString(),
      weekStart,
      checkins,
      planStatus: view?.plan.status ?? null,
      engagement,
      isPlaceholder: true,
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
  const at = resolveNow(body.at)

  try {
    const { db } = await getSeededRuntimeDb()
    const result = await checkinLifestyleTask(db, {
      userId,
      taskId: body.taskId,
      checkinDate: body.checkinDate,
      at,
      status: body.status,
      note: body.note,
      evidenceStatus: body.evidenceStatus,
      hasDeviceData: body.hasDeviceData,
    })
    return NextResponse.json({ userId, at: at.toISOString(), ...result, isPlaceholder: true })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
