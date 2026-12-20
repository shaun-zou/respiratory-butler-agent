import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { buildAuditRecord, writeAudit } from '@/lib/guard/audit'
import { DEFAULT_THRESHOLDS, THRESHOLD_PROVENANCE, defaultRegistry } from '@/lib/rules/thresholds'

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

describe('阈值 provenance · v3（M0 收口）', () => {
  it('默认注册表升到 v3', () => {
    expect(defaultRegistry.ruleVersion).toBe('v3')
  })

  it('血氧 88%/12 分钟与漏气 24 L/min 维持现值并标为审定', () => {
    expect(DEFAULT_THRESHOLDS.spo2LowThreshold).toBe(88)
    expect(DEFAULT_THRESHOLDS.spo2LowMinutes).toBe(12)
    expect(DEFAULT_THRESHOLDS.leakP95Watch).toBe(24)
    expect(THRESHOLD_PROVENANCE.spo2LowThreshold).toBe('confirmed')
    expect(THRESHOLD_PROVENANCE.spo2LowMinutes).toBe('confirmed')
    expect(THRESHOLD_PROVENANCE.leakP95Watch).toBe('confirmed')
  })

  it('已审定阈值不再列入待替换清单', () => {
    const placeholders = defaultRegistry.placeholders()
    expect(placeholders).not.toContain('spo2LowThreshold')
    expect(placeholders).not.toContain('spo2LowMinutes')
    expect(placeholders).not.toContain('leakP95Watch')
  })
})

describe('audit_logs.rule_version 落当前规则版本', () => {
  it('判定留痕写入 v3', async () => {
    await writeAudit(
      db,
      buildAuditRecord({
        messageId: 900,
        tier: 'LB-1',
        hitRuleIds: ['AR-02'],
        disclaimerIds: ['SA-1'],
        ruleVersion: defaultRegistry.ruleVersion,
      }),
    )
    const rows = await db.execute(sql`select rule_version from audit_logs where message_id = 900`)
    const row = rows.rows[0] as { rule_version: string }
    expect(row.rule_version).toBe('v3')
  })
})
