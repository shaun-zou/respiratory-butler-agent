/**
 * PG-06 能力入口清单接口（FR-CHAT-03）。
 *
 * 状态全部来自真实数据：设备绑定、最近一夜、近 14 晚样本、服务时段、夜间极简时段。
 */

import { NextResponse } from 'next/server'
import { eq, sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { devices } from '@/lib/db/schema'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { isMinimalMode } from '@/lib/rules/night-window'
import { capabilityList } from '@/lib/agent/capabilities'
import { toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'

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

function toSegment(r: Record<string, unknown>): TelemetrySegment {
  return {
    deviceSn: String(r.device_sn),
    model: String(r.model),
    firmware: String(r.firmware),
    nightDate: String(r.night_date),
    segmentNo: Number(r.segment_no),
    startTs: new Date(String(r.start_ts)),
    endTs: new Date(String(r.end_ts)),
    usageMinutes: toMaybeNumber(r.usage_minutes),
    eventIndex: toMaybeNumber(r.event_index),
    leakMedian: toMaybeNumber(r.leak_median),
    leakP95: toMaybeNumber(r.leak_p95),
    pressureAvg: toMaybeNumber(r.pressure_avg),
    pressureP95: toMaybeNumber(r.pressure_p95),
    mode: String(r.mode) as TelemetrySegment['mode'],
    alarmCodes: (r.alarm_codes ?? []) as string[],
    spo2Avg: toMaybeNumber(r.spo2_avg),
    spo2Min: toMaybeNumber(r.spo2_min),
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
  }
}

export async function GET(req: Request) {
  const cohortParam = new URL(req.url).searchParams.get('cohort')
  const cohort =
    cohortParam === 'PB-1' || cohortParam === 'PB-2' || cohortParam === 'PB-3' ? cohortParam : 'unknown'
  const { db } = await getDb()
  const deviceRows = await db.select().from(devices).where(eq(devices.deviceSn, SEED_DEVICE_SN)).limit(1)
  const device = deviceRows[0] ?? null

  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => b.localeCompare(a))
  const latestNight = dates[0] ?? null
  const sampleNights = dates
    .slice(0, 14)
    .map((d) => computeNightMetrics(d, segments))
    .filter((n) => n.quality === 'A' || n.quality === 'B').length

  const now = new Date()
  return NextResponse.json({
    items: capabilityList({
      deviceModel: device?.model ?? null,
      latestNight,
      sampleNights,
      nightMinimal: isMinimalMode(now),
      cohort,
    }),
    ruleVersion: defaultRegistry.ruleVersion,
  })
}
