/**
 * BE-07 增补 0013 · 询问确认留痕与计划版本历史（FR-LIFE-06）。
 *
 * 走真实 PGlite，锁定：
 * - 前滚：`lifestyle_engagement_acks` 表 + 唯一索引 + kind CHECK；`lifestyle_plans.revision_history` 列；
 * - 回滚：down 删表与列，up 可重放恢复且确认仍可幂等写入；
 * - 回滚脚本不影响 0011/0012 的生活方式六表与体重序列。
 */

import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDb, type Db } from '@/lib/db/client'
import { recordEngagementAck } from '@/lib/lifestyle/engagement-ack'

const UP_SQL = 'drizzle/0013_lifestyle_engagement_ack.sql'
const DOWN_SQL = 'drizzle/rollback/0013_lifestyle_engagement_ack.down.sql'
const ACK_TABLE = 'lifestyle_engagement_acks'

let db: Db
let close: () => Promise<void>

function statementsOf(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

async function runStatements(target: Db, path: string): Promise<number> {
  const statements = statementsOf(path)
  for (const statement of statements) {
    await target.execute(sql.raw(statement))
  }
  return statements.length
}

async function tableNames(target: Db): Promise<string[]> {
  const rows = await target.execute(
    sql`select table_name from information_schema.tables where table_schema = 'public'`,
  )
  return rows.rows.map((r) => String((r as { table_name: string }).table_name))
}

async function columnNames(target: Db, table: string): Promise<string[]> {
  const rows = await target.execute(
    sql`select column_name from information_schema.columns where table_name = ${table}`,
  )
  return rows.rows.map((r) => String((r as { column_name: string }).column_name))
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
})

afterAll(async () => {
  await close()
})

describe('0013 前滚', () => {
  it('ack 表、唯一索引、kind CHECK 与 revision_history 列就绪', async () => {
    expect(await tableNames(db)).toContain(ACK_TABLE)
    expect(await columnNames(db, 'lifestyle_plans')).toContain('revision_history')

    const indexes = await db.execute(
      sql`select indexname, indexdef from pg_indexes where tablename = ${ACK_TABLE}`,
    )
    const defs = indexes.rows.map(
      (row) =>
        `${String((row as { indexname: string }).indexname)}:${String((row as { indexdef: string }).indexdef)}`,
    )
    expect(
      defs.some(
        (item) =>
          item.startsWith('lifestyle_ack_user_plan_revision_kind:') && /unique/i.test(item),
      ),
    ).toBe(true)

    const checks = await db.execute(
      sql`select constraint_name from information_schema.table_constraints
          where table_name = ${ACK_TABLE} and constraint_type = 'CHECK'`,
    )
    expect(
      checks.rows.map((row) => String((row as { constraint_name: string }).constraint_name)),
    ).toContain('lifestyle_ack_kind_check')
  })
})

describe('0013 回滚演练', () => {
  it('down 删表与列；up 重放恢复且确认可幂等写入', async () => {
    const downCount = await runStatements(db, DOWN_SQL)
    expect(await tableNames(db)).not.toContain(ACK_TABLE)
    expect(await columnNames(db, 'lifestyle_plans')).not.toContain('revision_history')
    // 不影响 0011/0012
    expect(await tableNames(db)).toEqual(
      expect.arrayContaining(['lifestyle_plans', 'lifestyle_weight_records']),
    )

    const upCount = await runStatements(db, UP_SQL)
    expect(await tableNames(db)).toContain(ACK_TABLE)
    expect(await columnNames(db, 'lifestyle_plans')).toContain('revision_history')

    const first = await recordEngagementAck(db, {
      userId: 'u-ack-0013',
      planId: 1,
      planRevision: 1,
      kind: 'interruption_skip',
    })
    const second = await recordEngagementAck(db, {
      userId: 'u-ack-0013',
      planId: 1,
      planRevision: 1,
      kind: 'interruption_skip',
    })
    expect(first.action).toBe('inserted')
    expect(second.action).toBe('unchanged')
    expect(second.ack.ackKey).toBe('1|1|interruption_skip')
    expect(downCount + upCount).toBeGreaterThan(0)
  })
})
