/**
 * PG-03 指标详情接口（FR-RPT-04/06、FR-MON-02~06/13；AC-10/AC-23）。
 *
 * GET ?metric=usage|ahi|leak&window=14：按治疗夜口径重算近 14 晚，返回趋势、基线、术语卡。
 * 指标只在规则引擎算，页面不重算。
 */

import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import { buildMetricDetail, isMetricKey } from '@/lib/reports/metric-detail'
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
  const { searchParams } = new URL(req.url)
  const metric = searchParams.get('metric') ?? 'ahi'
  if (!isMetricKey(metric)) {
    return NextResponse.json({ error: '未知的指标' }, { status: 400 })
  }
  const windowParam = Number(searchParams.get('window') ?? DEFAULT_WINDOW_NIGHTS)
  const windowNights = Number.isFinite(windowParam) && windowParam > 0 ? Math.min(30, windowParam) : DEFAULT_WINDOW_NIGHTS

  const { db } = await getDb()
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => a.localeCompare(b))
  const windowDates = dates.slice(-windowNights)
  const nights = windowDates.map((d) => computeNightMetrics(d, segments))

  return NextResponse.json({
    empty: nights.length === 0,
    detail: buildMetricDetail({
      metric,
      nights,
      windowNights,
      ruleVersion: defaultRegistry.ruleVersion,
    }),
  })
}
