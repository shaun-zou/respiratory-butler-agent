/**
 * PG-20 数据导出（DP-02）。
 * 导出画像与设置、授权、会话消息、近 30 夜指标、工单与判定留痕，JSON 下载。
 */

import { NextResponse } from 'next/server'
import { desc, eq } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import {
  auditLogs,
  handoffs,
  messages,
  nights,
  profile,
  userConsents,
} from '@/lib/db/schema'
import { sql } from 'drizzle-orm'
import { EXPORT_SCOPE } from '@/lib/privacy/consents'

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
  const [profileRows, consentRows, messageRows, nightRows, handoffRows, auditRows] = await Promise.all([
    db.select().from(profile).where(eq(profile.userId, SEED_USER_ID)),
    db.select().from(userConsents).where(eq(userConsents.userId, SEED_USER_ID)),
    db.select().from(messages).orderBy(messages.createdAt),
    db.select().from(nights).where(eq(nights.userId, SEED_USER_ID)).orderBy(desc(nights.nightDate)).limit(30),
    db.select().from(handoffs),
    db.select().from(auditLogs).limit(200),
  ])

  const payload = {
    exportedAt: new Date().toISOString(),
    scope: EXPORT_SCOPE,
    profile: profileRows[0] ?? null,
    consents: consentRows.map((c) => ({ key: c.consentKey, granted: c.granted, updatedAt: c.updatedAt })),
    sessions: messageRows.map((m) => ({
      sessionId: m.sessionId,
      role: m.role,
      content: m.content,
      tier: m.tier,
      createdAt: m.createdAt,
    })),
    nights: nightRows,
    handoffs: handoffRows,
    audit: auditRows,
    note: '设备原始波形不在导出范围；判定留痕只含规则、档位与版本，不含对话正文。',
  }

  return new NextResponse(JSON.stringify(payload, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="respiratory-butler-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  })
}
