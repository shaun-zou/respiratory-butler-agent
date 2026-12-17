/**
 * PG-25 结论溯源接口（FR-RPT-10；AC-14/AC-25）。
 *
 * 返回依据条目（SRC + kb_id + 版本）、数据范围与样本晚数、最近更新与 RULE_VERSION。
 * 溯源缺任一项时 conclusionAllowed=false，上层不得展示结论。
 */

import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, seedDatabase } from '@/lib/db/seed'
import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { CALIBER_NOTE } from '@/lib/scenarios/aa4-morning'
import { buildTraceBundle, METRIC_KB, metricKbIds, type TraceScope } from '@/lib/kb/evidence'
import type { TelemetrySegment } from '@/lib/telemetry/fields'
import { toMaybeNumber } from '@/lib/telemetry/fields'

const SCOPES: readonly TraceScope[] = ['morning', 'weekly', 'metric']
const METRICS = ['usage', 'ahi', 'leak'] as const
type MetricKey = (typeof METRICS)[number]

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

function availableOf(n: NightMetrics): Partial<Record<MetricKey, boolean>> {
  const usable = n.quality === 'A' || n.quality === 'B'
  return {
    usage: usable && n.usageMinutes !== null,
    ahi: usable && n.ahi !== null,
    leak: usable && n.leakP95 !== null,
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const scopeParam = searchParams.get('scope') ?? 'morning'
  const scope = (SCOPES as readonly string[]).includes(scopeParam) ? (scopeParam as TraceScope) : 'morning'
  const metricParam = searchParams.get('m') ?? 'ahi'
  const metric = (METRICS as readonly string[]).includes(metricParam) ? (metricParam as MetricKey) : 'ahi'
  const requestedNight = searchParams.get('night')

  const { db } = await getDb()
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
  )
  const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
  const dates = [...new Set(segments.map((s) => s.nightDate))].sort((a, b) => b.localeCompare(a))

  const target = requestedNight && dates.includes(requestedNight) ? requestedNight : dates[0]
  if (!target) {
    const bundle = buildTraceBundle({
      scope,
      kbIds: scope === 'metric' ? [METRIC_KB[metric]] : [],
      data: {
        device: null,
        rangeFrom: null,
        rangeTo: null,
        sampleNights: 0,
        lastUpdate: null,
        ruleVersion: defaultRegistry.ruleVersion,
        caliberNote: CALIBER_NOTE,
      },
    })
    return NextResponse.json({ empty: true, targetNight: null, ...bundle })
  }

  const windowNights = scope === 'morning' ? 1 : scope === 'weekly' ? 7 : 14
  const inWindow = dates.filter((d) => d <= target).slice(0, windowNights)
  const nights = inWindow.map((d) => computeNightMetrics(d, segments))
  const sampleNights = nights.filter((n) => n.quality === 'A' || n.quality === 'B').length
  const latest = nights[0] ?? null

  const kbIds =
    scope === 'metric'
      ? [METRIC_KB[metric]]
      : scope === 'weekly'
        ? metricKbIds({ usage: true, ahi: true, leak: true })
        : metricKbIds(latest ? availableOf(latest) : {})

  const latestAt = segments.reduce<Date | null>(
    (acc, s) => (acc === null || s.ingestedAt > acc ? s.ingestedAt : acc),
    null,
  )
  const model = segments[0]?.model ?? null
  const masked = SEED_DEVICE_SN.slice(-4)

  const bundle = buildTraceBundle({
    scope,
    kbIds,
    data: {
      device: model ? `${model}（序列号 ****${masked}）` : null,
      rangeFrom: inWindow[inWindow.length - 1] ?? null,
      rangeTo: target,
      sampleNights,
      lastUpdate: latestAt ? latestAt.toISOString() : null,
      ruleVersion: defaultRegistry.ruleVersion,
      caliberNote: CALIBER_NOTE,
    },
  })

  return NextResponse.json({
    empty: false,
    targetNight: target,
    // C/D 级夜按口径不出结论，此时没有需要溯源的结论，页面需说明原因而不是只报缺失
    reason:
      scope === 'morning' && latest && latest.quality !== 'A' && latest.quality !== 'B'
        ? `昨夜数据不完整（${latest.quality} 级），先不出结论，因此没有需要溯源的结论。`
        : null,
    ...bundle,
  })
}
