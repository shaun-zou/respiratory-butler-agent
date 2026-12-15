/**
 * PG-20 隐私与授权中心（DP-01~04，AC-05）。
 *
 * GET 返回逐项授权、导出/删除范围说明与当前数据量；授权撤回走 /api/privacy/consents。
 */

import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { userConsents } from '@/lib/db/schema'
import { eq } from 'drizzle-orm'
import { DELETE_SCOPE, EXPORT_SCOPE, consentView, shareLinksActive } from '@/lib/privacy/consents'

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
  const rows = await db.select().from(userConsents).where(eq(userConsents.userId, SEED_USER_ID))
  const items = consentView(
    rows.map((r) => ({
      consentKey: r.consentKey,
      granted: r.granted,
      updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
    })),
  )

  const counts = await db.execute(sql`
    select
      (select count(*)::int from messages) as messages,
      (select count(*)::int from handoffs) as handoffs,
      (select count(*)::int from telemetry_segments) as segments
  `)
  const row = counts.rows[0] as { messages: number; handoffs: number; segments: number }

  return NextResponse.json({
    consents: items,
    shareLinks: { active: shareLinksActive(items), count: 0 },
    exportScope: EXPORT_SCOPE,
    deleteScope: DELETE_SCOPE,
    counts: { messages: row.messages, handoffs: row.handoffs, segments: row.segments },
  })
}
