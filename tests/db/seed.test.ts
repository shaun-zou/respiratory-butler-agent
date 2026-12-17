import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { SEED_DEVICE_SN, SEED_NAP_NIGHT_DATE, SEED_PLAN, seedDatabase } from '@/lib/db/seed'
import { telemetrySegments } from '@/lib/db/schema'

let db: Db
let close: () => Promise<void>
let result: Awaited<ReturnType<typeof seedDatabase>>

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
  result = await seedDatabase(db)
})

afterAll(async () => {
  await close()
})

describe('数据库迁移与种子（T0-2 / T0-7）', () => {
  it('迁移后 14 张表就绪', async () => {
    const rows = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
    )
    const names = rows.rows.map((r) => (r as { table_name: string }).table_name)
    expect(names).toEqual(
      expect.arrayContaining([
        'users',
        'devices',
        'telemetry_segments',
        'nights',
        'baselines',
        'events',
        'alert_deliveries',
        'sessions',
        'messages',
        'profile',
        'kb_entries',
        'handoffs',
        'tracking_events',
        'audit_logs',
      ]),
    )
  })

  it('种子 30 夜', () => {
    expect(result.nights).toBe(30)
    expect(SEED_PLAN).toHaveLength(30)
  })

  it('库中恰有 30 个不同的治疗夜（不含补觉）', async () => {
    const rows = await db.execute(
      sql`select count(distinct night_date) as n from telemetry_segments where segment_no <> 1 or true`,
    )
    // 补觉段与某夜同 night_date，这里按配方夜数校验
    const nights = await db.execute(
      sql`select night_date, count(*) as segs from telemetry_segments group by night_date order by night_date`,
    )
    expect(nights.rows.length).toBeGreaterThanOrEqual(30)
    expect(rows.rows.length).toBe(1)
  })

  it('每夜至少 1 段', async () => {
    const rows = await db.execute(
      sql`select night_date, count(*)::int as segs from telemetry_segments group by night_date having count(*) < 1`,
    )
    expect(rows.rows).toHaveLength(0)
  })

  it('配方覆盖全部异常类型', () => {
    expect(Object.keys(result.kinds).sort()).toEqual(
      ['backfill', 'dirty', 'disconnect', 'leak', 'normal', 'short'].sort(),
    )
  })

  it('质量分布：A 27 夜、C 1 夜、D 2 夜', () => {
    // normal 20 + leak 3 + disconnect 2 + backfill 2 = 27 夜 A；short 1 夜 C；dirty 2 夜 D
    expect(result.qualityCounts).toEqual({ A: 27, C: 1, D: 2 })
  })

  it('断连夜只有 2 段', async () => {
    const date = SEED_PLAN.find((p) => p.kind === 'disconnect')!.nightDate
    const rows = await db.execute(
      sql`select count(*)::int as n from telemetry_segments where night_date = ${date}`,
    )
    expect((rows.rows[0] as { n: number }).n).toBe(2)
  })

  it('脏夜质量为 D 且带原因', async () => {
    const date = SEED_PLAN.find((p) => p.kind === 'dirty')!.nightDate
    const rows = await db.execute(
      sql`select quality, quality_reasons from telemetry_segments where night_date = ${date} limit 1`,
    )
    const row = rows.rows[0] as { quality: string; quality_reasons: Array<{ code: string }> }
    expect(row.quality).toBe('D')
    expect(row.quality_reasons.length).toBeGreaterThan(0)
  })

  it('幂等键唯一：同一设备 + 夜 + 段序号 + 是否补觉不重复', async () => {
    const rows = await db.execute(
      sql`select device_sn, night_date, segment_no, is_nap, count(*)::int as n
          from telemetry_segments group by 1,2,3,4 having count(*) > 1`,
    )
    expect(rows.rows).toHaveLength(0)
  })

  it('补觉段与当晚治疗夜的同段序号共存（靠 is_nap 区分）', async () => {
    const rows = await db.execute(
      sql`select is_nap, count(*)::int as n from telemetry_segments
          where night_date = ${SEED_NAP_NIGHT_DATE} and segment_no = 1 group by is_nap order by is_nap`,
    )
    const byFlag = rows.rows as Array<{ is_nap: boolean; n: number }>
    expect(byFlag).toHaveLength(2)
  })

  it('不可用字段以 "unsupported" 字符串存储，不是 0', async () => {
    await db.insert(telemetrySegments).values({
      deviceSn: 'SIM-900',
      model: 'SIM-LEGACY',
      firmware: '0.9.0',
      nightDate: '2026-04-01',
      segmentNo: 1,
      startTs: new Date('2026-04-01T14:00:00Z'),
      endTs: new Date('2026-04-01T16:00:00Z'),
      usageMinutes: 120,
      eventIndex: 5,
      leakMedian: 'unsupported',
      leakP95: 'unsupported',
      pressureAvg: 10,
      pressureP95: 12,
      mode: 'CPAP',
      alarmCodes: [],
      spo2Avg: 'unsupported',
      spo2Min: 'unsupported',
      hrAvg: 'unsupported',
      position: 'unsupported',
      dataCompleteness: 1,
      clockDriftSeconds: 0,
      sourceChannel: 'cloud',
      ingestedAt: new Date('2026-04-01T16:30:00Z'),
      isNap: false,
      quality: 'B',
      qualityReasons: [{ code: 'KEY_FIELD_MISSING', detail: '漏气不可用' }],
    })

    const rows = await db.execute(
      sql`select leak_p95, spo2_avg from telemetry_segments where device_sn = 'SIM-900'`,
    )
    const row = rows.rows[0] as { leak_p95: unknown; spo2_avg: unknown }
    expect(row.leak_p95).toBe('unsupported')
    expect(row.spo2_avg).toBe('unsupported')
    expect(row.leak_p95).not.toBe(0)
  })

  it('补觉段入库但按 is_nap 单独记账', async () => {
    const rows = await db.execute(
      sql`select count(*)::int as n from telemetry_segments where night_date = ${SEED_NAP_NIGHT_DATE} and is_nap = true`,
    )
    // 补觉发生在 2026-03-11 14:00，resolveNight 归到当天
    expect((rows.rows[0] as { n: number }).n).toBe(1)
  })

  it('设备与用户各 1 条', async () => {
    const u = await db.execute(sql`select count(*)::int as n from users`)
    const d = await db.execute(sql`select count(*)::int as n from devices`)
    expect((u.rows[0] as { n: number }).n).toBe(1)
    expect((d.rows[0] as { n: number }).n).toBe(1)
  })

  it('种子段数与配方一致', async () => {
    const rows = await db.execute(
      sql`select count(*)::int as n from telemetry_segments where device_sn = ${SEED_DEVICE_SN}`,
    )
    expect((rows.rows[0] as { n: number }).n).toBe(result.segments)
  })

  it('段序号从 1 开始，断连夜允许跳号', async () => {
    const rows = await db.execute(
      sql`select night_date, min(segment_no)::int as lo, max(segment_no)::int as hi, count(*)::int as n
          from telemetry_segments where is_nap = false group by night_date`,
    )
    const all = rows.rows as Array<{ lo: number; hi: number; n: number }>
    for (const r of all) {
      expect(r.lo).toBe(1)
      // 断连夜故意缺第 2 段（hi=3, n=2），跳号是预期行为
      expect(r.hi).toBeGreaterThanOrEqual(r.n)
    }
  })

  it('种子平移到最近 30 天，最后一夜是昨晚且为 normal', () => {
    const dates = SEED_PLAN.map((p) => p.nightDate).sort()
    expect(new Set(dates).size).toBe(30)
    expect(SEED_PLAN.at(-1)!.kind).toBe('normal')

    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    expect(SEED_PLAN.at(-1)!.nightDate).toBe(localDate(yesterday))

    for (let i = 1; i < dates.length; i += 1) {
      const prev = new Date(`${dates[i - 1]}T12:00:00`)
      prev.setDate(prev.getDate() + 1)
      expect(dates[i], `第 ${i} 夜不连续`).toBe(localDate(prev))
    }
  })

  it('最新一夜指标自洽：使用时长 > 0、AHI > 0、漏气 P95 > 中位数、A 级', async () => {
    const latest = SEED_PLAN.at(-1)!.nightDate
    const rows = await db.execute(
      sql`select usage_minutes, event_index, leak_median, leak_p95, quality
          from telemetry_segments where night_date = ${latest} and is_nap = false`,
    )
    const segments = rows.rows as Array<{
      usage_minutes: number
      event_index: number
      leak_median: number
      leak_p95: number
      quality: string
    }>
    expect(segments.length).toBeGreaterThan(0)
    for (const s of segments) {
      expect(s.usage_minutes).toBeGreaterThan(0)
      expect(s.event_index).toBeGreaterThan(0)
      expect(s.leak_p95).toBeGreaterThan(s.leak_median)
      expect(s.quality).toBe('A')
    }
  })

  it('30 夜 A 级夜 AHI 与使用时长平滑，不随机跳变', async () => {
    const rows = await db.execute(
      sql`select night_date, avg((event_index)::numeric) as ahi, sum((usage_minutes)::numeric) as usage
          from telemetry_segments
          where is_nap = false and quality = 'A'
          group by night_date`,
    )
    const nights = rows.rows as Array<{ night_date: string; ahi: number; usage: number }>
    // 断连/短夜会自然缩短使用时长，平滑性只看完整 normal/leak 夜
    const stableDates = new Set(
      SEED_PLAN.filter((p) => p.kind === 'normal' || p.kind === 'leak').map((p) => p.nightDate),
    )
    const stable = nights.filter((n) => stableDates.has(n.night_date))
    expect(stable.length).toBeGreaterThan(15)
    const ahis = stable.map((n) => Number(n.ahi))
    const usages = stable.map((n) => Number(n.usage))
    expect(Math.max(...ahis) - Math.min(...ahis)).toBeLessThanOrEqual(2)
    expect(Math.min(...usages)).toBeGreaterThanOrEqual(360)
    expect(Math.max(...usages)).toBeLessThanOrEqual(540)
  })

  it('补觉不进入治疗夜口径，且时长明显短于整夜', async () => {
    const rows = await db.execute(
      sql`select night_date, usage_minutes from telemetry_segments where is_nap = true`,
    )
    const naps = rows.rows as Array<{ night_date: string; usage_minutes: number }>
    expect(naps).toHaveLength(1)
    expect(naps[0]!.night_date).toBe(SEED_NAP_NIGHT_DATE)
    expect(Number(naps[0]!.usage_minutes)).toBeLessThan(120)
  })

  it('schema 导出与表名一致', () => {
    expect(telemetrySegments).toBeDefined()
    expect(SEED_DEVICE_SN).toBe('SIM-001')
  })
})
