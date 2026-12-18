/**
 * PG-20 注销与删除（DP-03）。
 *
 * 彻底删除该用户的遥测原始段、派生夜指标、设备绑定、画像、授权、会话消息、
 * 工单、事件与提醒、埋点与判定留痕；删除不可恢复。
 * 仅保留一条最小注销留痕（不含任何健康数据），并阻止空库自动补种子。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import { deleteAllUserData } from '@/lib/privacy/delete-user-data'
import { resetAllChatSessions } from '@/lib/agent/session-store'

const Body = z.object({
  confirm: z.literal('DELETE'),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) dbPromise = getRuntimeDb()
  return dbPromise
}

async function counts(db: Awaited<ReturnType<typeof getDb>>['db']) {
  const rows = await db.execute(
    sql`select
      (select count(*)::int from telemetry_segments) as segments,
      (select count(*)::int from nights) as nights,
      (select count(*)::int from devices) as devices,
      (select count(*)::int from messages) as messages`,
  )
  return rows.rows[0] as { segments: number; nights: number; devices: number; messages: number }
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: '需要二次确认（confirm=DELETE）' }, { status: 400 })
  }

  const { db } = await getDb()
  const result = await deleteAllUserData(db)
  resetAllChatSessions()

  const left = await counts(db)
  return NextResponse.json({
    ok: true,
    kept: {
      telemetrySegments: left.segments,
      nights: left.nights,
      devices: left.devices,
      auditTombstone: result.keptAuditTombstone,
      reason:
        '健康数据已全部删除，仅保留一条不含健康数据的注销留痕，用于阻止空库自动补种子。',
    },
    deleted: {
      userId: SEED_USER_ID,
      scope:
        'telemetry_segments, nights, devices, profile, consents, messages, sessions, handoffs, audit, events, alerts, baselines, tracking',
      counts: result.deleted,
    },
  })
}
