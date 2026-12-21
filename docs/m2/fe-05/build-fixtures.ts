/**
 * M2-2 FE-05 证据夹具生成（P1-1 返工）。
 *
 * 目的：04–08 的浏览器证据不再手写 payload，统一用 BE-03 同一构建函数
 * `buildWeeklyComparison` + 真实 PGlite 种子 14 晚数据生成，保证
 * `sampleNights` / `band` / `text` 与数值自洽。
 *
 * 运行（在仓库根目录）：
 *   ./node_modules/.bin/tsx docs/m2/fe-05/build-fixtures.ts
 *
 * 产物：docs/m2/fe-05/fixtures.json（入库，供 capture-browser.mjs 复现）。
 * 本脚本只读 telemetry_segments，不写库、不改 BE-03 接口与口径。
 */

import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { getRuntimeDb } from '@/lib/db/runtime'
import { SEED_DEVICE_SN, SEED_MODEL, ensureSeeded } from '@/lib/db/seed'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { defaultRegistry } from '@/lib/rules/thresholds'
import { DEFAULT_WINDOW_NIGHTS } from '@/lib/rules/baseline'
import {
  buildWeeklyComparison,
  type PopulationSnapshot,
} from '@/lib/reports/comparison'
import { parseSpo2Samples, toMaybeNumber, type TelemetrySegment } from '@/lib/telemetry/fields'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures.json')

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
    spo2Samples: parseSpo2Samples(r.spo2_samples),
    hrAvg: toMaybeNumber(r.hr_avg),
    position: r.position as TelemetrySegment['position'],
    dataCompleteness: Number(r.data_completeness),
    clockDriftSeconds: Number(r.clock_drift_seconds),
    sourceChannel: String(r.source_channel) as TelemetrySegment['sourceChannel'],
    ingestedAt: new Date(String(r.ingested_at)),
    isNap: Boolean(r.is_nap),
  }
}

const { db, client } = await getRuntimeDb()
await ensureSeeded(db)

const rows = await db.execute(
  sql`select * from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false`,
)
const segments = rows.rows.map((r) => toSegment(r as Record<string, unknown>))
const dates = [...new Set(segments.map((s) => s.nightDate))]
  .sort((a, b) => b.localeCompare(a))
  .slice(0, DEFAULT_WINDOW_NIGHTS)
const nights = dates.map((d) => computeNightMetrics(d, segments))
const ruleVersion = defaultRegistry.ruleVersion

/** 人群快照只用于夹具；分位与真实窗口值保持同一方向，避免截图自相矛盾 */
const SNAPSHOT: PopulationSnapshot = {
  source: '平台内同年龄段匿名分位',
  sampleSize: 200,
  ageBand: '30–39 岁',
  percentiles: {
    usage: { p25: 300, p50: 360, p75: 420 },
    ahi: { p25: 2, p50: 4, p75: 6 },
    leak: { p25: 8, p50: 12, p75: 16 },
  },
}

const fixtures = {
  meta: {
    generatedAt: new Date().toISOString(),
    device: SEED_DEVICE_SN,
    model: SEED_MODEL,
    windowNights: DEFAULT_WINDOW_NIGHTS,
    ruleVersion,
    source: 'PGlite telemetry_segments + computeNightMetrics + buildWeeklyComparison（与 BE-03 路由同源）',
  },
  weekly: {
    empty: nights.length === 0,
    comparison: buildWeeklyComparison({ nights, surface: 'weekly', population: null, ruleVersion }),
  },
  available: {
    empty: nights.length === 0,
    comparison: buildWeeklyComparison({
      nights,
      surface: 'user_ask',
      population: SNAPSHOT,
      ruleVersion,
    }),
  },
  sourceUnavailable: {
    empty: nights.length === 0,
    comparison: buildWeeklyComparison({
      nights,
      surface: 'user_ask',
      population: null,
      ruleVersion,
    }),
  },
  sampleBelowThreshold: {
    empty: nights.length === 0,
    comparison: buildWeeklyComparison({
      nights,
      surface: 'user_ask',
      population: { ...SNAPSHOT, sampleSize: 99 },
      ruleVersion,
    }),
  },
  missing: {
    empty: true,
    comparison: buildWeeklyComparison({ nights: [], surface: 'weekly', population: null, ruleVersion }),
  },
}

writeFileSync(OUT, `${JSON.stringify(fixtures, null, 2)}\n`)
console.log(`已写入 ${OUT}：${nights.length} 晚 / ${fixtures.weekly.comparison.sampleNights} 晚可用`)
await client.close()
