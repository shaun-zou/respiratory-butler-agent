import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics, formatUsage } from '@/lib/rules/metrics'
import { gradeNight } from '@/lib/rules/grade'
import { GRADE_LABEL } from '@/lib/types'
import { defaultRegistry } from '@/lib/rules/thresholds'
import type { TelemetrySegment } from '@/lib/telemetry/fields'
import { toMaybeNumber } from '@/lib/telemetry/fields'

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = createDb({ dataDir: process.env.PGLITE_DIR ?? './.pglite' })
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
        sql`select night_date from telemetry_segments where is_nap = false group by night_date order by night_date desc limit 1`,
      )
    ).rows[0] as { night_date: string } | undefined)?.night_date

  if (!target) {
    return NextResponse.json({ empty: true })
  }

  const rows = await db.execute(
    sql`select * from telemetry_segments where night_date = ${target} and device_sn = ${SEED_DEVICE_SN}`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const m = computeNightMetrics(target, segments)

  const graded = gradeNight({
    usageMinutes: m.usageMinutes,
    adherenceOk: m.adherenceOk,
    ahi: m.ahi,
    leakP95: m.leakP95,
    spo2LowMinutes: 0,
    quality: m.quality,
    complianceOk: true,
  })

  const lastUpdate = segments
    .map((s) => s.ingestedAt.getTime())
    .sort((a, b) => b - a)[0]

  return NextResponse.json({
    nightDate: target,
    usage: formatUsage(m.usageMinutes),
    ahi: m.ahi,
    leakP95: m.leakP95,
    quality: m.quality,
    grade: graded.grade,
    gradeLabel: graded.grade ? GRADE_LABEL[graded.grade] : null,
    reasons: graded.reasons,
    sampleNights: 1,
    window: target,
    lastUpdate: lastUpdate ? new Date(lastUpdate).toISOString().slice(11, 16) : '—',
    ruleVersion: defaultRegistry.ruleVersion,
    isPlaceholder: true,
  })
}
