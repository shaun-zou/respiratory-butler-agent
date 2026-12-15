/**
 * PG-20 注销与删除（DP-03）。
 *
 * 删除画像、授权、会话消息、工单、事件与提醒、派生指标、埋点与判定留痕；删除不可恢复。
 * 设备原始分段（telemetry_segments）与设备绑定暂留：DP-03 要求一并删除，但需服务侧
 * 同步注销设备，已登记为待拍板项，页面对用户明确说明。
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID } from '@/lib/db/seed'
import {
  alertDeliveries,
  auditLogs,
  baselines,
  events,
  handoffs,
  messages,
  nights,
  profile,
  sessions,
  trackingEvents,
  userConsents,
} from '@/lib/db/schema'
import { resetAllChatSessions } from '@/lib/agent/session-store'

const Body = z.object({
  confirm: z.literal('DELETE'),
})

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) dbPromise = getRuntimeDb()
  return dbPromise
}

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: '需要二次确认（confirm=DELETE）' }, { status: 400 })
  }

  const { db } = await getDb()
  await db.delete(messages)
  await db.delete(sessions)
  await db.delete(handoffs)
  await db.delete(auditLogs)
  await db.delete(trackingEvents)
  await db.delete(alertDeliveries)
  await db.delete(events)
  await db.delete(nights)
  await db.delete(baselines)
  await db.delete(profile)
  await db.delete(userConsents)

  resetAllChatSessions()

  const left = await db.execute(
    sql`select count(*)::int as segments from telemetry_segments where device_sn is not null`,
  )
  return NextResponse.json({
    ok: true,
    kept: {
      telemetrySegments: (left.rows[0] as { segments: number }).segments,
      reason: '设备原始分段与设备绑定需服务侧同步注销，本机 MVP 暂留，已登记待拍板。',
    },
    deleted: {
      userId: SEED_USER_ID,
      scope: 'profile, consents, messages, sessions, handoffs, audit, events, alerts, nights, baselines, tracking',
    },
  })
}
