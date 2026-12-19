/**
 * 首次选择落库接口（AC-33）。
 *
 * POST 把「有设备 / 没有设备」的首次选择写入 `users.cohort`；
 * GET 返回当前落库分群，供验证与排障使用。
 *
 * 只接受两种选择值，不接受任意 cohort，避免前端绕过分流口径直接改库。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getRuntimeDb } from '@/lib/db/runtime'
import { ensureSeeded } from '@/lib/db/seed'
import { loadPersistedCohortFrom, saveCohortChoice } from '@/lib/setup/cohort-store'

const Body = z.object({
  choice: z.enum(['has', 'none']),
})

export async function GET() {
  const { db } = await getRuntimeDb()
  return NextResponse.json({ cohort: await loadPersistedCohortFrom(db) })
}

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null)
  const parsed = Body.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'invalid_choice' }, { status: 400 })
  }

  const { db } = await getRuntimeDb()
  // 首次访问可能还没触发种子：先补齐种子用户与数据，再更新分群
  await ensureSeeded(db)
  const cohort = await saveCohortChoice(db, parsed.data.choice)
  return NextResponse.json({ ok: true, cohort })
}
