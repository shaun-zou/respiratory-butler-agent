/**
 * 遥测导入（阶段 3）：解析、逐行校验、幂等与 DQ 分档。
 *
 * 约束：DQ 沿用 rules/quality；不可用字段只能落 "unsupported"/"parse_error"，不得写 0。
 */

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { telemetrySegments } from '@/lib/db/schema'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { parseCsv, parseTelemetryFile } from '@/lib/telemetry/import-parse'
import { PARSE_ERROR, UNSUPPORTED, type TelemetrySegment } from '@/lib/telemetry/fields'

const BASE_ROW = {
  device_sn: 'SIM-001',
  model: 'SIM-100',
  firmware: '1.4.2',
  night_date: '2026-03-02',
  segment_no: 1,
  start_ts: '2026-03-02T22:30:00.000Z',
  end_ts: '2026-03-03T01:00:00.000Z',
  usage_minutes: 148,
  event_index: 4.1,
  leak_median: 11.2,
  leak_p95: 16.8,
  pressure_avg: 10.1,
  pressure_p95: 12.2,
  mode: 'APAP',
  alarm_codes: [],
  spo2_avg: 95.2,
  spo2_min: 90.1,
  hr_avg: 62,
  position: { supine: 0.6, lateral: 0.4, prone: 0.1, upright: 0 },
  data_completeness: 1,
  clock_drift_seconds: -12,
  source_channel: 'cloud',
  ingested_at: '2026-03-03T01:30:00.000Z',
  is_nap: false,
}

function jsonOf(rows: unknown[]): string {
  return JSON.stringify({ _notice: '示例数据，待审核', segments: rows })
}

describe('文件解析与逐行校验', () => {
  it('JSON：合法行归一化为段，标注原样带回', () => {
    const parsed = parseTelemetryFile(jsonOf([BASE_ROW]), 'json')
    expect(parsed.errors).toEqual([])
    expect(parsed.notice).toBe('示例数据，待审核')
    expect(parsed.segments).toHaveLength(1)
    const seg = parsed.segments[0] as TelemetrySegment
    expect(seg.segmentNo).toBe(1)
    expect(seg.usageMinutes).toBe(148)
    expect(seg.position).toEqual({ supine: 0.6, lateral: 0.4, prone: 0.1, upright: 0 })
    expect(seg.isNap).toBe(false)
  })

  it('空单元格按 unsupported 收敛，不写 0', () => {
    const parsed = parseTelemetryFile(jsonOf([{ ...BASE_ROW, leak_p95: '', spo2_min: null }]), 'json')
    expect(parsed.errors).toEqual([])
    expect(parsed.unavailableCells).toBe(2)
    const seg = parsed.segments[0] as TelemetrySegment
    expect(seg.leakP95).toBe(UNSUPPORTED)
    expect(seg.spo2Min).toBe(UNSUPPORTED)
  })

  it('保留 parse_error 哨兵，交由质量层判 D', () => {
    const parsed = parseTelemetryFile(jsonOf([{ ...BASE_ROW, leak_p95: PARSE_ERROR }]), 'json')
    expect(parsed.errors).toEqual([])
    expect((parsed.segments[0] as TelemetrySegment).leakP95).toBe(PARSE_ERROR)
  })

  it('无法解析的数值、缺失必填字段、时序倒置都报错且不入库', () => {
    const parsed = parseTelemetryFile(
      jsonOf([
        { ...BASE_ROW, usage_minutes: '一百' },
        { ...BASE_ROW, segment_no: 2, clock_drift_seconds: '' },
        { ...BASE_ROW, segment_no: 3, end_ts: '2026-03-02T22:00:00.000Z' },
      ]),
      'json',
    )
    expect(parsed.segments).toHaveLength(0)
    const codes = parsed.errors.map((e) => e.code)
    expect(codes).toContain('INVALID_NUMBER')
    expect(codes).toContain('MISSING_FIELD')
    expect(codes).toContain('INVALID_TIME_RANGE')
  })

  it('文件内重复幂等键被识别为错误', () => {
    const parsed = parseTelemetryFile(jsonOf([BASE_ROW, BASE_ROW]), 'json')
    expect(parsed.segments).toHaveLength(1)
    expect(parsed.errors.map((e) => e.code)).toContain('DUPLICATE_SEGMENT')
  })

  it('CSV：跳过注释行、支持引号与竖线报警码', () => {
    const csv = [
      '# 示例数据，待审核',
      'device_sn,model,firmware,night_date,segment_no,start_ts,end_ts,usage_minutes,event_index,leak_median,leak_p95,pressure_avg,pressure_p95,mode,alarm_codes,spo2_avg,spo2_min,hr_avg,position,data_completeness,clock_drift_seconds,source_channel,ingested_at,is_nap',
      'SIM-001,SIM-100,1.4.2,2026-03-02,1,2026-03-02T22:30:00.000Z,2026-03-03T01:00:00.000Z,148,4.1,11.2,16.8,10.1,12.2,APAP,A1|A2,95.2,90.1,62,"{""supine"":0.6,""lateral"":0.4}",1,-12,cloud,2026-03-03T01:30:00.000Z,false',
    ].join('\n')
    const parsed = parseTelemetryFile(csv, 'csv')
    expect(parsed.errors).toEqual([])
    expect(parsed.notice).toBe('示例数据，待审核')
    const seg = parsed.segments[0] as TelemetrySegment
    expect(seg.alarmCodes).toEqual(['A1', 'A2'])
    expect(seg.position).toEqual({ supine: 0.6, lateral: 0.4, prone: 0, upright: 0 })
  })

  it('CSV 解析器保留物理行号，便于定位错误行', () => {
    const parsed = parseCsv('a,b\n1,2\n')
    expect(parsed.rows[0]?.row).toBe(2)
  })

  it('仓库内的 30 夜示例数据（示例数据，待审核）可零错误解析', () => {
    const json = parseTelemetryFile(readFileSync('samples/telemetry/30-nights.json', 'utf8'), 'json')
    const csv = parseTelemetryFile(readFileSync('samples/telemetry/30-nights.csv', 'utf8'), 'csv')
    expect(json.errors).toEqual([])
    expect(csv.errors).toEqual([])
    expect(json.segments.length).toBe(csv.segments.length)
    expect(json.segments.length).toBe(87)
    expect(new Set(json.segments.map((s) => s.nightDate)).size).toBe(30)
    expect(json.notice).toContain('示例数据，待审核')
  })
})

describe('落库幂等与 DQ 分档', () => {
  let db: Db
  let close: () => Promise<void>

  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
  })

  afterAll(async () => {
    await close()
  })

  function night(date: string, segs: Array<Partial<TelemetrySegment>> = []): TelemetrySegment[] {
    return segs.map((override, i) => ({
      deviceSn: 'SIM-001',
      model: 'SIM-100',
      firmware: '1.4.2',
      nightDate: date,
      segmentNo: i + 1,
      startTs: new Date(`${date}T22:30:00.000Z`),
      endTs: new Date(`${date}T23:00:00.000Z`),
      usageMinutes: 150,
      eventIndex: 4,
      leakMedian: 11,
      leakP95: 17,
      pressureAvg: 10,
      pressureP95: 12,
      mode: 'APAP',
      alarmCodes: [],
      spo2Avg: 95,
      spo2Min: 90,
      hrAvg: 62,
      position: { supine: 0.6, lateral: 0.4, prone: 0, upright: 0 },
      dataCompleteness: 1,
      clockDriftSeconds: 5,
      sourceChannel: 'cloud',
      ingestedAt: new Date(`${date}T23:30:00.000Z`),
      isNap: false,
      ...override,
    }))
  }

  it('首次导入为新增，重复导入同内容全部跳过', async () => {
    const segments = night('2026-04-01', [{}, {}])
    const first = await importTelemetrySegments(db, segments)
    expect(first.nights[0]?.action).toBe('inserted')
    expect(first.nights[0]?.quality).toBe('A')
    expect(first.segmentsWritten).toBe(2)

    const second = await importTelemetrySegments(
      db,
      night('2026-04-01', [{}, {}]).map((s) => ({ ...s, ingestedAt: new Date() })),
    )
    expect(second.nights[0]?.action).toBe('skipped')
    expect(second.segmentsUnchanged).toBe(2)

    const rows = await db
      .select()
      .from(telemetrySegments)
      .where(and(eq(telemetrySegments.deviceSn, 'SIM-001'), eq(telemetrySegments.nightDate, '2026-04-01')))
    expect(rows).toHaveLength(2)
  })

  it('同夜内容变化时整夜替换，不残留旧段', async () => {
    const first = await importTelemetrySegments(db, night('2026-04-02', [{}, {}, {}]))
    expect(first.nights[0]?.action).toBe('inserted')

    const second = await importTelemetrySegments(db, night('2026-04-02', [{ leakP95: 40 }, { leakP95: 41 }]))
    expect(second.nights[0]?.action).toBe('replaced')

    const rows = await db
      .select()
      .from(telemetrySegments)
      .where(and(eq(telemetrySegments.deviceSn, 'SIM-001'), eq(telemetrySegments.nightDate, '2026-04-02')))
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.segmentNo).sort()).toEqual([1, 2])
  })

  it('脏数据落 D，补觉单独定级不拖累治疗夜', async () => {
    const segments = [
      ...night('2026-04-03', [{}, {}]),
      ...night('2026-04-03', [{ segmentNo: 1, isNap: true, usageMinutes: 40, endTs: new Date('2026-04-03T23:10:00.000Z') }]),
      ...night('2026-04-04', [{ leakP95: PARSE_ERROR, clockDriftSeconds: 360 }]),
    ]
    const summary = await importTelemetrySegments(db, segments)
    const byDate = Object.fromEntries(summary.nights.map((n) => [n.nightDate, n]))
    expect(byDate['2026-04-03']?.quality).toBe('A')
    expect(byDate['2026-04-04']?.quality).toBe('D')

    const napRows = await db.execute(
      sql`select quality, quality_reasons from telemetry_segments where night_date = '2026-04-03' and is_nap = true`,
    )
    const nap = napRows.rows[0] as { quality: string; quality_reasons: Array<{ code: string }> }
    expect(nap.quality).toBe('C')
    expect(nap.quality_reasons.map((r) => r.code)).toContain('INSUFFICIENT_SAMPLE')
  })
})
