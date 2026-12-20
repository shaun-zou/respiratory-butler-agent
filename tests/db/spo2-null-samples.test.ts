/**
 * DATA-02 回归：30 夜样例文件不含 spo2_samples 时，
 * 落库为 null、整夜低氧分钟为 null（不是 0），不得把「无样本」当成「0 分钟」。
 */

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { importTelemetrySegments } from '@/lib/db/telemetry-import'
import { computeNightMetrics } from '@/lib/rules/metrics'
import { parseTelemetryFile } from '@/lib/telemetry/import-parse'

const JSON_PATH = 'samples/telemetry/30-nights.json'
const CSV_PATH = 'samples/telemetry/30-nights.csv'

const jsonParsed = parseTelemetryFile(readFileSync(JSON_PATH, 'utf8'), 'json')
const csvParsed = parseTelemetryFile(readFileSync(CSV_PATH, 'utf8'), 'csv')

describe('30 夜样例不含原始血氧样本', () => {
  it('JSON / CSV 解析结果均无 spo2Samples', () => {
    expect(jsonParsed.errors).toEqual([])
    expect(csvParsed.errors).toEqual([])
    for (const seg of [...jsonParsed.segments, ...csvParsed.segments]) {
      expect(seg.spo2Samples).toBeUndefined()
    }
  })
})

describe('无样本落库与指标（PGlite）', () => {
  let db: Db
  let close: () => Promise<void>

  beforeAll(async () => {
    const created = await createDb({ migrateOnCreate: true })
    db = created.db
    close = () => created.client.close()
    await importTelemetrySegments(db, jsonParsed.segments)
  })

  afterAll(async () => {
    await close()
  })

  it('spo2_samples 列全部为 null，不写 0 / 空数组', async () => {
    const rows = await db.execute(
      sql`select count(*)::int as total,
                 count(spo2_samples)::int as with_samples
          from telemetry_segments`,
    )
    const row = rows.rows[0] as { total: number; with_samples: number }
    expect(Number(row.total)).toBeGreaterThan(0)
    expect(Number(row.with_samples)).toBe(0)
  })

  it('A 级夜 spo2LowMinutes 为 null 且不为 0', () => {
    const dates = [...new Set(jsonParsed.segments.map((s) => s.nightDate))].sort()
    const nightly = dates
      .map((date) => computeNightMetrics(date, jsonParsed.segments))
      .filter((m) => m.quality === 'A')
    expect(nightly.length).toBeGreaterThan(0)
    for (const m of nightly) {
      expect(m.spo2LowMinutes).toBeNull()
      expect(m.spo2LowMinutes).not.toBe(0)
    }
  })
})
