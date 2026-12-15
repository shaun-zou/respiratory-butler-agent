/**
 * PG-09 睡前就绪清单接口（FR-PREP-10）。
 *
 * GET 返回清单模板与设备/数据状态；勾选状态由客户端持久化（24 小时内不重复提醒）。
 */

import { NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { devices } from '@/lib/db/schema'
import { READINESS_ITEMS } from '@/lib/prep/readiness'
import { defaultRegistry } from '@/lib/rules/thresholds'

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
  const deviceRows = await db.select().from(devices).where(eq(devices.deviceSn, SEED_DEVICE_SN)).limit(1)
  const device = deviceRows[0] ?? null
  const latest = await db.execute(
    sql`select night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false order by night_date desc limit 1`,
  )

  return NextResponse.json({
    items: READINESS_ITEMS,
    device: device ? { model: device.model, firmware: device.firmware } : null,
    latestNight: (latest.rows[0] as { night_date: string } | undefined)?.night_date ?? null,
    ruleVersion: defaultRegistry.ruleVersion,
  })
}
