/**
 * DATA-02 四类血氧夹具回放（M2-1）。
 *
 * 覆盖：低氧夜 / 正常夜 / 无血氧能力 / DQ 异常；模拟器可复现；
 * 落库幂等（同内容重复导入不新增、不重复插入）。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { gradeNight } from '@/lib/rules/grade'
import { deriveSpo2LowMinutes } from '@/lib/rules/spo2'
import { buildSpo2Fixtures, type Spo2Fixture } from '@/lib/telemetry/fixtures'
import { parseSpo2Samples, UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

const DATES = ['2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15']

function shiftedFixtures(): Array<Spo2Fixture & { nightDate: string }> {
  return buildSpo2Fixtures().map((f, i) => {
    const nightDate = DATES[i]!
    return {
      ...f,
      nightDate,
      segments: f.segments.map((s) => ({ ...s, nightDate })),
    }
  })
}

function actualOf(f: { segments: TelemetrySegment[]; nightDate: string }) {
  const m = computeNightMetrics(f.nightDate, f.segments)
  return {
    quality: m.quality,
    spo2LowMinutes: m.spo2LowMinutes ?? null,
    grade: gradeNight({
      usageMinutes: m.usageMinutes,
      adherenceOk: m.adherenceOk,
      ahi: m.ahi,
      leakP95: m.leakP95,
      spo2LowMinutes: m.spo2LowMinutes,
      quality: m.quality,
    }).grade,
  }
}

describe('四类夹具与期望一致', () => {
  it('低氧夜：14 分钟 <88%，ACTION', () => {
    const low = shiftedFixtures().find((f) => f.kind === 'low-spo2')!
    expect(actualOf(low)).toEqual({ quality: 'A', spo2LowMinutes: 14, grade: 'ACTION' })
  })

  it('正常夜：0 分钟，GOOD', () => {
    const normal = shiftedFixtures().find((f) => f.kind === 'normal-spo2')!
    expect(actualOf(normal)).toEqual({ quality: 'A', spo2LowMinutes: 0, grade: 'GOOD' })
  })

  it('无血氧能力：unsupported 而不是 0', () => {
    const noSpo2 = shiftedFixtures().find((f) => f.kind === 'no-spo2-capability')!
    const actual = actualOf(noSpo2)
    expect(actual.quality).toBe('B')
    expect(actual.spo2LowMinutes).toBe(UNSUPPORTED)
    expect(actual.spo2LowMinutes).not.toBe(0)
    for (const seg of noSpo2.segments) expect(seg.spo2Samples).toBeUndefined()
  })

  it('DQ 异常：聚合值干净、仅样本级解析失败，夜质量降 D 且不出分档', () => {
    const dq = shiftedFixtures().find((f) => f.kind === 'dq-anomaly')!
    // 聚合字段必须干净：不能靠 leak / 时钟漂移等其他异常把夜拖成 D
    for (const seg of dq.segments) {
      expect(seg.leakP95).not.toBe('parse_error')
      expect(seg.clockDriftSeconds).toBeLessThanOrEqual(120)
      expect(typeof seg.spo2Avg).toBe('number')
      expect(typeof seg.spo2Min).toBe('number')
      expect(seg.spo2Avg).not.toBe('parse_error')
      expect(seg.spo2Min).not.toBe('parse_error')
    }
    const sampleErrors = dq.segments
      .flatMap((s) => s.spo2Samples ?? [])
      .filter((s) => s.spo2 === 'parse_error')
    expect(sampleErrors.length).toBeGreaterThan(0)
    expect(actualOf(dq)).toEqual({ quality: 'D', spo2LowMinutes: 'parse_error', grade: null })
  })

  it('模拟器可复现：两次构建结果一致', () => {
    expect(buildSpo2Fixtures()).toEqual(buildSpo2Fixtures())
  })

  it('低氧样本严格低于 confirmed 阈值', () => {
    const low = shiftedFixtures().find((f) => f.kind === 'low-spo2')!
    const values = low.segments
      .flatMap((s) => s.spo2Samples ?? [])
      .map((s) => s.spo2)
      .filter((v): v is number => typeof v === 'number')
    expect(values.filter((v) => v < 88)).toHaveLength(14)
    expect(Math.min(...values)).toBeGreaterThanOrEqual(80)
  })
})

describe('落库与幂等（PGlite）', () => {
  let db: Db
  let close: () => Promise<void>
  let fixtures: Array<Spo2Fixture & { nightDate: string }>

  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
    fixtures = shiftedFixtures()
  })

  afterAll(async () => {
    await close()
  })

  it('首次导入四类夹具均写入，字段以 unsupported / parse_error 落库', async () => {
    const segments = fixtures.flatMap((f) => f.segments)
    const summary = await importTelemetrySegments(db, segments)
    expect(summary.nights).toHaveLength(4)
    expect(summary.nights.every((n) => n.action === 'inserted')).toBe(true)

    const noSpo2 = fixtures.find((f) => f.kind === 'no-spo2-capability')!
    const noRows = await db.execute(
      sql`select spo2_samples, spo2_avg from telemetry_segments where night_date = ${noSpo2.nightDate}`,
    )
    for (const row of noRows.rows as Array<{ spo2_samples: unknown; spo2_avg: unknown }>) {
      expect(row.spo2_samples).toBeNull()
      expect(row.spo2_avg).toBe(UNSUPPORTED)
    }
  })

  it('重复导入同内容全部跳过，不重复插入', async () => {
    const segments = fixtures.flatMap((f) => f.segments)
    const before = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    const summary = await importTelemetrySegments(db, segments)
    expect(summary.nights.every((n) => n.action === 'skipped')).toBe(true)
    expect(summary.nights).toHaveLength(fixtures.length)
    expect(summary.segmentsWritten).toBe(0)
    const after = await db.execute(sql`select count(*)::int as n from telemetry_segments`)
    expect(Number((after.rows[0] as { n: number }).n)).toBe(Number((before.rows[0] as { n: number }).n))
  })

  it('从库内原始样本可回放低氧分钟', async () => {
    const low = fixtures.find((f) => f.kind === 'low-spo2')!
    const rows = await db.execute(
      sql`select spo2_samples from telemetry_segments where night_date = ${low.nightDate} order by segment_no`,
    )
    const samples = (rows.rows as Array<{ spo2_samples: unknown }>).flatMap(
      (r) => parseSpo2Samples(r.spo2_samples) ?? [],
    )
    const result = deriveSpo2LowMinutes(samples)
    expect(result.status).toBe('ok')
    expect(result.minutes).toBe(14)
  })
})
