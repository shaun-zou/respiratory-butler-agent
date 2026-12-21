/**
 * 生活方式提示接口（BE-07；FR-LIFE-05；AC-19）。
 *
 * POST /api/lifestyle/tips  生成一条到点的生活方式提示（每日 ≤1，计入全局非安全类提醒预算）
 *
 * 复用 RE-03 / BE-08：LA-3、非安全类日预算槽位、强度档位、夜间静默与去重键；
 * 不新增阈值、不新增表。夜间 23:30–07:00 直接不下发，不落库、不占配额。
 * 无真实推送通道：`push` 恒为 not_configured，不声称已推送。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import { dispatchLifestyleTip } from '@/lib/lifestyle/tip-service'
import { LIFESTYLE_GENERAL_NOTE } from '@/lib/lifestyle/copy'
import { resolveNow } from '@/lib/ui/clock'
import { lifestyleErrorResponse } from '@/app/api/lifestyle/shared'

const Body = z.object({
  userId: z.string().min(1).max(120).optional(),
  at: z.string().datetime({ offset: true }).optional(),
  taskId: z.number().int().positive().nullish(),
  nightDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
})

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
    const result = await dispatchLifestyleTip(db, {
      userId,
      at,
      taskId: body.taskId ?? null,
      nightDate: body.nightDate ?? null,
    })
    return NextResponse.json({
      ...result,
      isPlaceholder: true,
      note: `${LIFESTYLE_GENERAL_NOTE} 生活方式提示每日最多 1 条，并占用非安全类每日提醒额度。nightDate 不参与上限判定，响应 localDate 为服务端按 at 派生的实际值。`,
    })
  } catch (error) {
    return lifestyleErrorResponse(error)
  }
}
