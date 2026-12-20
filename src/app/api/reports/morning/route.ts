import { NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { createDb } from '@/lib/db/client'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, SEED_MODEL, SEED_USER_ID, ensureSeeded } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import {
  buildMorningSummary,
  MORNING_SAMPLE_WINDOW_NIGHTS,
  sampleNightsOf,
} from '@/lib/scenarios/aa4-morning'
import { buildMorningReportPayload } from '@/lib/reports/morning'
import {
  applySpo2LinkRecord,
  loadSpo2LinkHistory,
  recordSpo2Link,
} from '@/lib/reports/spo2-link-store'
import { buildSpo2LinkEvents } from '@/lib/tracking/spo2-link-events'
import { persistTrackingEvents } from '@/lib/tracking/store'
import { resolveTrackingIdentity } from '@/lib/tracking/identity'
import type { CommonProps } from '@/lib/tracking/events'
import { APP_VERSION } from '@/lib/version'
import { resolveNow } from '@/lib/ui/clock'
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
  // BE-02：真实设备序列号。多设备家庭按设备隔离，缺省仍取种子设备。
  const deviceSn = searchParams.get('device') ?? SEED_DEVICE_SN

  const { db } = await getDb()

  // P1-2（RE-02 收口）：先取近 14 夜日期，再按夜界裁剪段行；无 spo2 样本的夜不解析 jsonb。
  const dateRows = nightDate
    ? await db.execute(
        sql`select distinct night_date from telemetry_segments where device_sn = ${deviceSn} and is_nap = false and night_date <= ${nightDate} order by night_date desc limit ${MORNING_SAMPLE_WINDOW_NIGHTS}`,
      )
    : await db.execute(
        sql`select distinct night_date from telemetry_segments where device_sn = ${deviceSn} and is_nap = false order by night_date desc limit ${MORNING_SAMPLE_WINDOW_NIGHTS}`,
      )

  const windowDates = dateRows.rows.map((r) => String((r as { night_date: string }).night_date))
  const target = nightDate ?? windowDates[0]

  if (!target) {
    return NextResponse.json({ empty: true })
  }

  // 取数：目标夜 + 近 14 天窗口（FR-RPT-05），指标全部由治疗夜口径计算
  const minDate = windowDates[windowDates.length - 1] ?? target
  const rows = await db.execute(
    sql`select * from telemetry_segments where device_sn = ${deviceSn} and is_nap = false and night_date >= ${minDate} and night_date <= ${target}`,
  )
  const allSegments = rows.rows.map((r) => {
    const record = r as Record<string, unknown>
    // 只有目标夜需要低氧分钟；窗口内其余夜只参与质量/样本晚数统计
    return toSegment(record, { parseSpo2: String(record.night_date) === target })
  })
  const targetSegments = allSegments.filter((s) => s.nightDate === target)
  const metrics = computeNightMetrics(target, allSegments)

  const sampleNights = sampleNightsOf(windowDates.map((d) => computeNightMetrics(d, allSegments)))

  // 时间口径与夜间守卫一致：APP_NOW 可固定，便于晨间/夜间的确定性验证
  const at = resolveNow()
  // BE-02：同一设备同一治疗夜 24h 内已触达的联动记录，交给 RE-02 去重
  let spo2LinkHistory: Awaited<ReturnType<typeof loadSpo2LinkHistory>> = []
  try {
    spo2LinkHistory = await loadSpo2LinkHistory(db, { deviceSn, nightDate: target, at })
  } catch {
    // 历史读不到时按「未联动过」处理，不阻塞摘要（AC-21 不断供）
    spo2LinkHistory = []
  }

  const summary = buildMorningSummary({
    nightDate: target,
    metrics,
    sampleNights,
    ruleVersion: defaultRegistry.ruleVersion,
    at,
    deviceSn,
    spo2LinkHistory,
  })

  // 埋点与落库身份：按请求用户 / 库内 cohort 取，不硬编码种子用户与 PB-2
  const identity = await resolveTrackingIdentity(db, {
    userId: searchParams.get('user') ?? searchParams.get('userId'),
    cohort: searchParams.get('cohort'),
    sessionId: searchParams.get('session') ?? searchParams.get('sessionId'),
    deviceSn,
  })

  // BE-02：联动结果落库（键 = deviceSn|治疗夜|spo2_low 唯一），重复/并发请求不再触达/埋点
  let record: Awaited<ReturnType<typeof recordSpo2Link>> | null = null
  if (summary.spo2Link) {
    try {
      record = await recordSpo2Link(db, {
        decision: summary.spo2Link,
        deviceSn,
        userId: identity?.userId ?? SEED_USER_ID,
        nightDate: target,
        at,
      })
    } catch {
      record = null
    }
  }
  const decision = summary.spo2Link && record ? applySpo2LinkRecord(summary.spo2Link, record) : summary.spo2Link

  if (decision && record && identity !== null) {
    const common: CommonProps = {
      user_id: identity.userId,
      cohort: identity.cohort,
      session_id: identity.sessionId,
      app_version: APP_VERSION,
      os: 'web',
      device_model: targetSegments[0]?.model ?? SEED_MODEL,
      ts_client: at.getTime(),
      ts_server: Date.now(),
    }
    try {
      await persistTrackingEvents(
        db,
        buildSpo2LinkEvents({ common, decision, record, quality: summary.quality, nightDate: target }),
      )
    } catch {
      // 埋点失败不影响摘要返回（AC-21 不断供）
    }
  }

  const lastUpdate = targetSegments.map((s) => s.ingestedAt.getTime()).sort((a, b) => b - a)[0]

  return NextResponse.json(
    buildMorningReportPayload(
      decision === summary.spo2Link ? summary : { ...summary, spo2Link: decision },
      lastUpdate ? new Date(lastUpdate).toISOString().slice(11, 16) : null,
      sampleNights,
      record,
    ),
  )
}
