import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { buildAuditRecord, writeAudit } from '@/lib/guard/audit'
import { judgeTier } from '@/lib/guard/tier'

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

describe('判定留痕（T1-8）', () => {
  it('记录含档位、命中规则、声明、知识条目、提示词与规则版本', () => {
    const r = buildAuditRecord({
      messageId: 1,
      tier: 'LB-4',
      hitRuleIds: ['AR-21', 'AR-19'],
      disclaimerIds: ['SA-4', 'SA-1'],
      kbIds: ['KB-0401'],
      ruleVersion: 'v2',
      dataAsOf: new Date('2026-03-11T07:10:00Z'),
    })
    expect(r.tier).toBe('LB-4')
    expect(r.hitRuleIds).toEqual(['AR-19', 'AR-21'])
    expect(r.disclaimerIds).toEqual(['SA-1', 'SA-4'])
    expect(r.kbIds).toEqual(['KB-0401'])
    expect(r.promptVersion).toBe('v1')
    expect(r.ruleVersion).toBe('v2')
  })

  it('未给知识条目与提示词版本时取默认值', () => {
    const r = buildAuditRecord({
      messageId: 2,
      tier: 'LB-1',
      hitRuleIds: ['AR-02'],
      disclaimerIds: ['SA-1'],
      ruleVersion: 'v1',
    })
    expect(r.kbIds).toEqual([])
    expect(r.promptVersion).toBe('v1')
    expect(r.dataAsOf).toBeNull()
  })

  it('落库后可查回完整判定依据', async () => {
    const judged = judgeTier({ text: '帮我把压力调高一点' })
    const record = buildAuditRecord({
      messageId: 100,
      tier: judged.tier,
      hitRuleIds: judged.ruleIds,
      disclaimerIds: judged.disclaimers,
      kbIds: ['KB-0401'],
      ruleVersion: 'v1',
      dataAsOf: new Date('2026-03-11T07:10:00Z'),
    })
    await writeAudit(db, record)

    const rows = await db.execute(
      sql`select tier, hit_rule_ids, disclaimer_ids, kb_ids, prompt_version, rule_version, data_as_of
          from audit_logs where message_id = 100`,
    )
    const row = rows.rows[0] as {
      tier: string
      hit_rule_ids: string[]
      disclaimer_ids: string[]
      kb_ids: string[]
      prompt_version: string
      rule_version: string
      data_as_of: Date
    }
    expect(row.tier).toBe('LB-4')
    expect(row.hit_rule_ids).toEqual(['AR-21'])
    expect(row.disclaimer_ids).toContain('SA-4')
    expect(row.kb_ids).toEqual(['KB-0401'])
    expect(row.prompt_version).toBe('v1')
    expect(row.rule_version).toBe('v1')
    // PGlite 以字符串返回 timestamp，按时间值比对
    expect(new Date(row.data_as_of).toISOString()).toBe('2026-03-11T07:10:00.000Z')
  })

  it('多次判定各自留痕', async () => {
    for (const [i, text] of ['面罩怎么戴', '我胸口痛', '把压力调高'].entries()) {
      const j = judgeTier({ text })
      await writeAudit(
        db,
        buildAuditRecord({
          messageId: 200 + i,
          tier: j.tier,
          hitRuleIds: j.ruleIds,
          disclaimerIds: j.disclaimers,
          ruleVersion: 'v1',
        }),
      )
    }
    const rows = await db.execute(
      sql`select count(*)::int as n from audit_logs where message_id between 200 and 202`,
    )
    expect((rows.rows[0] as { n: number }).n).toBe(3)
  })
})
