/**
 * PG-10 使用当下纠错接口（FR-PREP-11，AA-2）。
 *
 * GET 只返回设备连接状态与「示例数据，待审核」的事件流 + 对应的确定性纠正；
 * 不做实时波形、不写库、不调模型。夜间由页面按本地时段收口为短句。
 */

import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN } from '@/lib/db/seed'
import { devices } from '@/lib/db/schema'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { SAMPLE_EVENTS, buildUsingCorrection } from '@/lib/live/using-correction'

async function getDb() {
  return getSeededRuntimeDb()
}

export async function GET() {
  const { db } = await getDb()
  const deviceRows = await db.select().from(devices).where(eq(devices.deviceSn, SEED_DEVICE_SN)).limit(1)
  const device = deviceRows[0] ?? null

  return NextResponse.json({
    online: device !== null,
    device: device ? { model: device.model, firmware: device.firmware } : null,
    events: SAMPLE_EVENTS,
    corrections: SAMPLE_EVENTS.map((event) => buildUsingCorrection(event.kind)),
    ruleVersion: defaultRegistry.ruleVersion,
  })
}
