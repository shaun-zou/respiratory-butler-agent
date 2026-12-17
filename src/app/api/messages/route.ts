/**
 * PG-27 消息中心（FR-MON-07/08/09；AC-11）。
 *
 * 只读 alert_deliveries 与 events；返回提醒历史、当日打扰预算余量与静默时段状态。
 */

import { NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { alertDeliveries, events } from '@/lib/db/schema'
import { buildMessageCenter } from '@/lib/monitor/message-center'
import { DEFAULT_THRESHOLDS, defaultRegistry } from '@/lib/rules/thresholds'
import { isMinimalMode } from '@/lib/rules/night-window'
import type { AlertLevel } from '@/lib/types'

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    const rows = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    if ((rows.rows[0] as { n: number }).n === 0) {
      await seedDatabase(db)
    }
  }
  return dbPromise
}

export async function GET() {
  const { db } = await getDb()
  const rows = await db
    .select()
    .from(alertDeliveries)
    .leftJoin(events, eq(alertDeliveries.eventId, events.id))

  const now = new Date()
  const view = buildMessageCenter({
    rows: rows.map((r) => ({
      id: r.alert_deliveries.id,
      eventId: r.alert_deliveries.eventId,
      channel: r.alert_deliveries.channel,
      deliveredAt: r.alert_deliveries.deliveredAt,
      suppressedReason: r.alert_deliveries.suppressedReason,
      userFeedback: r.alert_deliveries.userFeedback,
      nightDate: r.events?.nightDate ?? null,
      eventType: r.events?.type ?? null,
      alertLevel: (r.events?.alertLevel ?? null) as AlertLevel | null,
    })),
    now,
    budgetLimit: DEFAULT_THRESHOLDS.dailyAlertBudget,
    silent: {
      active: isMinimalMode(now),
      label: '免打扰时段 23:30–07:00：非安全类提醒只记录，不推送',
    },
  })

  return NextResponse.json({
    ...view,
    ruleVersion: defaultRegistry.ruleVersion,
    settingsHref: '/settings/profile',
  })
}
