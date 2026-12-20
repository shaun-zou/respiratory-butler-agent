/**
 * DP-03 注销删除彻底性（P0）。
 *
 * 真实写库：注销后遥测原始段、派生夜指标、设备绑定必须为 0；
 * 注销留痕只保留一条不含健康数据的最小记录；
 * 空库自动补种子必须被注销留痕拦住，晨报不能再返回旧指标。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import {
  DELETION_TOMBSTONE_PROMPT,
  SEED_DEVICE_SN,
  SEED_PLAN,
  SEED_USER_ID,
  ensureSeeded,
  seedDatabase,
} from '@/lib/db/seed'
import { deleteAllUserData } from '@/lib/privacy/delete-user-data'
import { auditLogs, nights, spo2LinkRecords } from '@/lib/db/schema'

let db: Db
let close: () => Promise<void>

async function count(table: string): Promise<number> {
  const rows = await db.execute(sql.raw(`select count(*)::int as n from ${table}`))
  return Number((rows.rows[0] as { n: number } | undefined)?.n ?? 0)
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
  await seedDatabase(db)
  // 派生夜指标：种子只写原始段，这里按真实链路补两晚派生结果，
  // 用于验证注销时 nights 表同样被清空（DP-03）。
  await db.insert(nights).values(
    SEED_PLAN.slice(-2).map((p) => ({
      userId: SEED_USER_ID,
      deviceSn: SEED_DEVICE_SN,
      nightDate: p.nightDate,
      usageMinutes: 372,
      ahi: 4.1,
      leakP95: 12.3,
      interruptions: 0,
      adherenceOk: true,
      quality: 'A',
      sampleHours: 6.2,
      isNap: false,
      isBackfilled: false,
      computedRuleVersion: 'v2',
    })),
  )
  // BE-02 血氧联动落库同样属于该用户的健康数据，注销时必须清除
  await db.insert(spo2LinkRecords).values({
    userId: SEED_USER_ID,
    deviceSn: SEED_DEVICE_SN,
    nightDate: SEED_PLAN.at(-1)!.nightDate,
    dedupeKey: `${SEED_DEVICE_SN}|${SEED_PLAN.at(-1)!.nightDate}|spo2_low`,
    ruleId: 'AR-09',
    alertLevel: 'LA-3',
    surface: 'morning_digest',
    status: 'linked',
    delivered: true,
    minutes: 14,
    decidedAt: new Date(),
  })
})

afterAll(async () => {
  await close()
})

describe('注销删除彻底性（DP-03 / PG-20）', () => {
  it('注销前确有遥测段、夜指标与设备绑定', async () => {
    expect(await count('telemetry_segments')).toBeGreaterThan(0)
    expect(await count('nights')).toBeGreaterThan(0)
    expect(await count('devices')).toBeGreaterThan(0)
  })

  it('注销后遥测原始段、派生夜指标、设备绑定全部为 0', async () => {
    const result = await deleteAllUserData(db)
    expect(await count('telemetry_segments')).toBe(0)
    expect(await count('nights')).toBe(0)
    expect(await count('devices')).toBe(0)
    expect(await count('messages')).toBe(0)
    expect(await count('handoffs')).toBe(0)
    expect(await count('spo2_link_records')).toBe(0)
    expect(result.deleted.spo2_link_records).toBe(1)
    expect(result.deleted.telemetry_segments).toBeGreaterThan(0)
    expect(result.keptAuditTombstone).toBe(true)
  })

  it('只保留一条不含健康数据的最小留痕', async () => {
    const rows = await db.execute(sql`select * from audit_logs`)
    expect(rows.rows).toHaveLength(1)
    const row = rows.rows[0] as Record<string, unknown>
    expect(row.prompt_version).toBe(DELETION_TOMBSTONE_PROMPT)
    expect(row.message_id).toBe(0)
    expect(row.hit_rule_ids).toEqual([])
    expect(row.disclaimer_ids).toEqual([])
    expect(row.kb_ids).toEqual([])
    expect(row.data_as_of).toBeNull()
    // 只有这一条，没有其它判定留痕
    expect(await count('audit_logs')).toBe(1)
    expect(await db.select().from(auditLogs)).toHaveLength(1)
  })

  it('空库自动补种子被注销留痕拦住：晨报取不到昨夜数据', async () => {
    const seeded = await ensureSeeded(db)
    expect(seeded.seeded).toBe(false)
    expect(await count('telemetry_segments')).toBe(0)
    expect(await count('nights')).toBe(0)

    // 与 /api/reports/morning 相同的取数：找不到目标夜 → 不返回旧指标
    const target = await db.execute(
      sql`select night_date from telemetry_segments where device_sn = ${SEED_DEVICE_SN} and is_nap = false group by night_date order by night_date desc limit 1`,
    )
    expect(target.rows).toHaveLength(0)
  })
})
