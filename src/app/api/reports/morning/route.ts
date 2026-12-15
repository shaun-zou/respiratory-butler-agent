import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import {
  buildMorningSummary,
  MORNING_SAMPLE_WINDOW_NIGHTS,
  sampleNightsOf,
} from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
import type { TelemetrySegment } from '@/lib/telemetry/fields'
import { toMaybeNumber } from '@/lib/telemetry/fields'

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
  const nightDate = searchParams.get('night')

  const { db } = await getDb()

  const target =
    nightDate ??
    ((
      await db.execute(
        sql`select night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false group by night_date order by night_date desc limit 1`,
      )
    ).rows[0] as { night_date: string } | undefined)?.night_date

  if (!target) {
    return NextResponse.json({ empty: true })
  }

  // 取数：目标夜 + 近 14 天窗口（FR-RPT-05），指标全部由治疗夜口径计算
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const allSegments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const targetSegments = allSegments.filter((s) => s.nightDate === target)
  const metrics = computeNightMetrics(target, allSegments)

  const windowDates = [...new Set(allSegments.map((s) => s.nightDate))]
    .filter((d) => d <= target)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, MORNING_SAMPLE_WINDOW_NIGHTS)
  const sampleNights = sampleNightsOf(windowDates.map((d) => computeNightMetrics(d, allSegments)))

  const summary = buildMorningSummary({
    nightDate: target,
    metrics,
    sampleNights,
    ruleVersion: defaultRegistry.ruleVersion,
  })

  const lastUpdate = targetSegments.map((s) => s.ingestedAt.getTime()).sort((a, b) => b - a)[0]

  return NextResponse.json(
    buildMorningReportPayload(
      summary,
      lastUpdate ? new Date(lastUpdate).toISOString().slice(11, 16) : null,
      sampleNights,
    ),
  )
}
