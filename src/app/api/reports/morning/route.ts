import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, ensureSeeded } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import {
  buildMorningSummary,
  MORNING_SAMPLE_WINDOW_NIGHTS,
  sampleNightsOf,
} from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
import type { TelemetrySegment } from '@/lib/telemetry/fields'
import { parseSpo2Samples, toMaybeNumber } from '@/lib/telemetry/fields'

let dbPromise: ReturnType<typeof createDb> | null = null

async function getDb() {
  if (!dbPromise) {
    dbPromise = getRuntimeDb()
    const { db } = await dbPromise
    await ensureSeeded(db)
  }
  return dbPromise
}

function toSegment(
  r: Record<string, unknown>,
  opts: { parseSpo2?: boolean } = {},
): TelemetrySegment {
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
    spo2Samples: opts.parseSpo2 === false ? undefined : parseSpo2Samples(r.spo2_samples),
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
    // 落库 DQ：不解析原始样本的夜用它保留样本级解析失败等结论（P1-2 / RE-02）
    persistedQuality: r.quality as TelemetrySegment['persistedQuality'],
    persistedQualityReasons: (r.quality_reasons ??
      []) as NonNullable<TelemetrySegment['persistedQualityReasons']>,
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const nightDate = searchParams.get('night')

  const { db } = await getDb()

  // P1-2（RE-02 收口）：先取近 14 夜日期，再按夜界裁剪段行；无 spo2 样本的夜不解析 jsonb。
  const dateRows = nightDate
    ? await db.execute(
        sql`select distinct night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false and night_date <= ${nightDate} order by night_date desc limit ${MORNING_SAMPLE_WINDOW_NIGHTS}`,
      )
    : await db.execute(
        sql`select distinct night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false order by night_date desc limit ${MORNING_SAMPLE_WINDOW_NIGHTS}`,
      )

  const windowDates = dateRows.rows.map((r) => String((r as { night_date: string }).night_date))
  const target = nightDate ?? windowDates[0]

  if (!target) {
    return NextResponse.json({ empty: true })
  }

  // 取数：目标夜 + 近 14 天窗口（FR-RPT-05），指标全部由治疗夜口径计算
  const minDate = windowDates[windowDates.length - 1] ?? target
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false and night_date >= ${minDate} and night_date <= ${target}`,
  )
  const allSegments = rows.rows.map((r) => {
    const record = r as Record<string, unknown>
    // 只有目标夜需要低氧分钟；窗口内其余夜只参与质量/样本晚数统计
    return toSegment(record, { parseSpo2: String(record.night_date) === target })
  })
  const targetSegments = allSegments.filter((s) => s.nightDate === target)
  const metrics = computeNightMetrics(target, allSegments)

  const sampleNights = sampleNightsOf(windowDates.map((d) => computeNightMetrics(d, allSegments)))

  const summary = buildMorningSummary({
    nightDate: target,
    metrics,
    sampleNights,
    ruleVersion: defaultRegistry.ruleVersion,
    at: new Date(),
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
