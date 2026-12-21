/**
 * DATA-01 首批：慢病域数据模型（迁移 / 回滚 / 标签与随访存取）。
 *
 * 覆盖验收：迁移前滚与回滚可执行、字段与 PRD 对应、无身份字段（无 PHI 明文列）、
 * 重复导入幂等；不含任何诊断、分层或用药判断。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb, type Db } from '@/lib/db/client'
import { SEED_USER_ID, seedDatabase } from '@/lib/db/seed'
import { importChronicTags, listChronicTags, listConfirmedChronicTags } from '@/lib/chronic/tags'
import {
  listFollowUpPlans,
  listFollowUpRecords,
  saveFollowUpRecord,
  setFollowUpPlanStatus,
  upsertFollowUpPlan,
} from '@/lib/chronic/follow-up'

const CHRONIC_TABLES = ['chronic_tags', 'follow_up_plans', 'follow_up_records']

let db: Db
let close: () => Promise<void>

const UP_SQL = 'drizzle/0007_chronic_domain.sql'
const DOWN_SQL = 'drizzle/rollback/0007_chronic_domain.down.sql'

function statementsOf(path: string): string[] {
  return readFileSync(path, 'utf8')
    .split('--> statement-breakpoint')
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

async function runStatements(target: Db, path: string): Promise<void> {
  for (const statement of statementsOf(path)) {
    await target.execute(sql.raw(statement))
  }
}

async function tableNames(target: Db): Promise<string[]> {
  const rows = await target.execute(
    sql`select table_name from information_schema.tables where table_schema = 'public'`,
  )
  return rows.rows.map((r) => String((r as { table_name: string }).table_name))
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
  await seedDatabase(db)
})

afterAll(async () => {
  await close()
})

describe('DATA-01 迁移：前滚', () => {
  it('慢病三表就绪，且不影响既有表', async () => {
    const names = await tableNames(db)
    for (const table of CHRONIC_TABLES) expect(names).toContain(table)
    expect(names).toContain('telemetry_segments')
  })

  it('关键唯一索引存在：标签去重、计划去重、到期记录去重', async () => {
    const rows = await db.execute(
      sql`select tablename, indexname, indexdef from pg_indexes
          where tablename in ('chronic_tags','follow_up_plans','follow_up_records')`,
    )
    const defs = rows.rows.map((r) => {
      const row = r as { tablename: string; indexname: string; indexdef: string }
      return `${row.indexname}:${row.indexdef}`
    })
    expect(defs.some((d) => d.startsWith('chronic_tag_user_tag:') && /unique/i.test(d))).toBe(true)
    expect(defs.some((d) => d.startsWith('follow_up_plan_user_key:') && /unique/i.test(d))).toBe(true)
    expect(defs.some((d) => d.startsWith('follow_up_record_plan_due:') && /unique/i.test(d))).toBe(true)
  })

  it('无身份字段列（无 PHI 明文外泄风险）', async () => {
    const rows = await db.execute(
      sql`select table_name, column_name from information_schema.columns
          where table_name in ('chronic_tags','follow_up_plans','follow_up_records')`,
    )
    const columns = rows.rows.map((r) => String((r as { column_name: string }).column_name))
    for (const banned of ['name', 'phone', 'mobile', 'email', 'id_card', 'id_number', 'address']) {
      expect(columns).not.toContain(banned)
    }
  })

  it('重复执行迁移安全（同一数据目录二次打开不报错）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'data01-migrate-'))
    try {
      const first = await createDb({ dataDir: dir, migrateOnCreate: true })
      await first.client.close()
      const second = await createDb({ dataDir: dir, migrateOnCreate: true })
      const names = await tableNames(second.db)
      await second.client.close()
      for (const table of CHRONIC_TABLES) expect(names).toContain(table)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('DATA-01 迁移：回滚演练', () => {
  it('down 删除三表，up 可重放恢复', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'data01-rollback-'))
    const created = await createDb({ dataDir: dir, migrateOnCreate: true })
    try {
      expect(await tableNames(created.db)).toEqual(expect.arrayContaining(CHRONIC_TABLES))

      await runStatements(created.db, DOWN_SQL)
      const afterDown = await tableNames(created.db)
      for (const table of CHRONIC_TABLES) expect(afterDown).not.toContain(table)
      expect(afterDown).toContain('telemetry_segments')

      await runStatements(created.db, UP_SQL)
      const afterUp = await tableNames(created.db)
      for (const table of CHRONIC_TABLES) expect(afterUp).toContain(table)

      // 重放后仍可写入，证明结构完整
      const imported = await importChronicTags(created.db, 'u-rollback', [
        { tag: 'hypertension', status: 'confirmed', source: 'self_report' },
      ])
      expect(imported.counts.confirmed).toBe(1)
    } finally {
      await created.client.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('DATA-01 标签：候选 / 确认 / 否认', () => {
  it('首次导入全部为候选，且固定标注非诊断', async () => {
    const result = await importChronicTags(db, SEED_USER_ID, [
      { tag: 'hypertension', status: 'candidate', source: 'self_report' },
      { tag: 'diabetes', status: 'candidate', source: 'self_report' },
      { tag: 'obesity', status: 'candidate', source: 'visit_backfill', sourceNote: '复诊材料回填' },
      { tag: 'copd', status: 'candidate', source: 'third_party' },
      { tag: 'heart_failure', status: 'candidate', source: 'third_party' },
      { tag: 'atrial_fibrillation', status: 'candidate', source: 'wear_days_rule' },
    ])
    expect(result.inserted).toBe(6)
    expect(result.counts).toEqual({ candidate: 6, confirmed: 0, rejected: 0 })

    const rows = await listChronicTags(db, SEED_USER_ID)
    expect(rows).toHaveLength(6)
    expect(rows.every((r) => r.notDiagnosis)).toBe(true)
    expect(rows.every((r) => r.decidedAt === null)).toBe(true)
  })

  it('确认与否认写入 decidedAt，候选不进入已确认列表', async () => {
    const before = await listChronicTags(db, SEED_USER_ID)
    const candidateAt = new Map(before.map((r) => [r.tag, r.candidateAt]))

    const result = await importChronicTags(db, SEED_USER_ID, [
      { tag: 'hypertension', status: 'confirmed', source: 'self_report' },
      { tag: 'diabetes', status: 'confirmed', source: 'self_report' },
      { tag: 'obesity', status: 'rejected', source: 'visit_backfill', sourceNote: '复诊材料回填' },
      { tag: 'copd', status: 'candidate', source: 'third_party' },
      { tag: 'heart_failure', status: 'candidate', source: 'third_party' },
      { tag: 'atrial_fibrillation', status: 'candidate', source: 'wear_days_rule' },
    ])
    expect(result.counts).toEqual({ candidate: 3, confirmed: 2, rejected: 1 })

    const confirmed = await listConfirmedChronicTags(db, SEED_USER_ID)
    expect(confirmed.map((r) => r.tag).sort()).toEqual(['diabetes', 'hypertension'])
    for (const row of confirmed) {
      expect(row.decidedAt).toBeInstanceOf(Date)
      // 确认不改候选时刻，保证「何时进入候选」可回看
      expect(row.candidateAt.getTime()).toBe(candidateAt.get(row.tag)!.getTime())
    }

    const rows = await listChronicTags(db, SEED_USER_ID)
    const rejected = rows.find((r) => r.tag === 'obesity')!
    expect(rejected.status).toBe('rejected')
    expect(rejected.decidedAt).toBeInstanceOf(Date)
  })

  it('重复导入幂等：内容一致不新增行、不改 updatedAt', async () => {
    const before = await listChronicTags(db, SEED_USER_ID)
    const updatedAt = new Map(before.map((r) => [r.tag, r.updatedAt.getTime()]))

    const result = await importChronicTags(db, SEED_USER_ID, [
      { tag: 'hypertension', status: 'confirmed', source: 'self_report' },
      { tag: 'diabetes', status: 'confirmed', source: 'self_report' },
      { tag: 'obesity', status: 'rejected', source: 'visit_backfill', sourceNote: '复诊材料回填' },
      { tag: 'copd', status: 'candidate', source: 'third_party' },
      { tag: 'heart_failure', status: 'candidate', source: 'third_party' },
      { tag: 'atrial_fibrillation', status: 'candidate', source: 'wear_days_rule' },
    ])
    expect(result.inserted).toBe(0)
    expect(result.updated).toBe(0)
    expect(result.unchanged).toBe(6)

    const after = await listChronicTags(db, SEED_USER_ID)
    expect(after).toHaveLength(6)
    for (const row of after) expect(row.updatedAt.getTime()).toBe(updatedAt.get(row.tag)!)
  })

  it('同一批内重复标签收敛为一条，未知标签码报错', async () => {
    const result = await importChronicTags(db, 'u-dedupe', [
      { tag: 'copd', status: 'candidate', source: 'self_report' },
      { tag: 'copd', status: 'confirmed', source: 'self_report' },
    ])
    expect(result.total).toBe(1)
    expect(result.counts.confirmed).toBe(1)

    await expect(
      importChronicTags(db, 'u-dedupe', [
        // 故意传入未登记标签码，验证入口校验
        { tag: 'asthma' as never, status: 'candidate', source: 'self_report' },
      ]),
    ).rejects.toThrow(/未知的慢病标签/)
  })
})

describe('DATA-01 随访计划与记录', () => {
  it('新建计划：未排期与未分层都用 null，不写 0 / 空串', async () => {
    const { plan, action } = await upsertFollowUpPlan(db, SEED_USER_ID, {
      planKey: 'general',
      owner: 'agent',
      channel: 'in_app',
      cadenceDays: 30,
      contentItems: ['adherence', 'symptoms'],
    })
    expect(action).toBe('inserted')
    expect(plan.revision).toBe(1)
    expect(plan.status).toBe('active')
    expect(plan.nextDueDate).toBeNull()
    expect(plan.riskTier).toBeNull()
  })

  it('重复写入同一内容幂等：不升 revision', async () => {
    const before = await listFollowUpPlans(db, SEED_USER_ID)
    const { plan, action } = await upsertFollowUpPlan(db, SEED_USER_ID, {
      planKey: 'general',
      owner: 'agent',
      channel: 'in_app',
      cadenceDays: 30,
      contentItems: ['adherence', 'symptoms'],
    })
    expect(action).toBe('unchanged')
    expect(plan.revision).toBe(before[0]!.revision)
  })

  it('按项修改升 revision，暂停/恢复留时间戳', async () => {
    const changed = await upsertFollowUpPlan(db, SEED_USER_ID, {
      planKey: 'general',
      owner: 'provider',
      channel: 'phone',
      cadenceDays: 30,
      contentItems: ['adherence', 'symptoms', 'leak'],
      nextDueDate: '2026-12-31',
    })
    expect(changed.action).toBe('updated')
    expect(changed.plan.revision).toBe(2)
    expect(changed.plan.owner).toBe('provider')
    expect(changed.plan.nextDueDate).toBe('2026-12-31')

    const paused = await setFollowUpPlanStatus(db, {
      userId: SEED_USER_ID,
      planKey: 'general',
      status: 'paused',
      reason: '用户要求暂停',
    })
    expect(paused.plan.status).toBe('paused')
    expect(paused.plan.pausedAt).toBeInstanceOf(Date)
    expect(paused.plan.revision).toBe(3)

    const resumed = await setFollowUpPlanStatus(db, {
      userId: SEED_USER_ID,
      planKey: 'general',
      status: 'active',
    })
    expect(resumed.plan.status).toBe('active')
    expect(resumed.plan.pausedAt).toBeNull()
  })

  it('随访周期必须是正整数天，内容项不能为空', async () => {
    await expect(
      upsertFollowUpPlan(db, SEED_USER_ID, {
        planKey: 'hypertension',
        owner: 'hospital',
        channel: 'visit',
        cadenceDays: 0,
        contentItems: ['adherence'],
      }),
    ).rejects.toThrow(/正整数/)

    await expect(
      upsertFollowUpPlan(db, SEED_USER_ID, {
        planKey: 'hypertension',
        owner: 'hospital',
        channel: 'visit',
        cadenceDays: 30,
        contentItems: [],
      }),
    ).rejects.toThrow(/不能为空/)
  })

  it('同一计划同一到期日重复写入只保留一行', async () => {
    const plans = await listFollowUpPlans(db, SEED_USER_ID)
    const plan = plans[0]!
    const first = await saveFollowUpRecord(db, {
      userId: SEED_USER_ID,
      planId: plan.id,
      dueDate: '2026-12-31',
      status: 'pending',
      answers: [],
    })
    expect(first.created).toBe(true)
    expect(first.record.summary).toBeNull()

    const second = await saveFollowUpRecord(db, {
      userId: SEED_USER_ID,
      planId: plan.id,
      dueDate: '2026-12-31',
      status: 'completed',
      answers: [
        { question: '这段时间症状有变化吗？', answer: '没有明显变化' },
        { question: '用药是否规律？', answer: '规律' },
        { question: '面罩舒适度如何？', answer: '早上有点压痕' },
        { question: '白天状态如何？', answer: '下午会困' },
        { question: '近期有就医吗？', answer: null },
      ],
      summary: {
        metricChanges: ['使用时长与上周持平（有效 11 晚）'],
        userStatement: '总体还可以',
        concerns: ['面罩压痕'],
        suggestedActions: ['自我观察'],
      },
      dataWindow: { windowNights: 14, usableNights: 11, status: 'insufficient_sample' },
    })
    expect(second.created).toBe(false)
    expect(second.record.status).toBe('completed')
    expect(second.record.completedAt).toBeInstanceOf(Date)

    const rows = await listFollowUpRecords(db, SEED_USER_ID)
    expect(rows.filter((r) => r.planId === plan.id && r.dueDate === '2026-12-31')).toHaveLength(1)
  })

  it('随访问题超过 5 个直接拒绝', async () => {
    const plans = await listFollowUpPlans(db, SEED_USER_ID)
    await expect(
      saveFollowUpRecord(db, {
        userId: SEED_USER_ID,
        planId: plans[0]!.id,
        dueDate: '2027-01-30',
        status: 'pending',
        answers: Array.from({ length: 6 }, (_, i) => ({ question: `问题 ${i + 1}`, answer: null })),
      }),
    ).rejects.toThrow(/不能超过 5 个/)
  })

  it('随访记录按到期日升序返回，便于复诊材料汇总', async () => {
    const rows = await listFollowUpRecords(db, SEED_USER_ID)
    const dates = rows.map((r) => r.dueDate)
    expect([...dates].sort()).toEqual(dates)
  })

  it('paused 原样再 upsert 仍为 paused，pausedAt 不被清空', async () => {
    const paused = await setFollowUpPlanStatus(db, {
      userId: SEED_USER_ID,
      planKey: 'general',
      status: 'paused',
      reason: '用户要求暂停',
    })
    expect(paused.plan.status).toBe('paused')
    const pausedAt = paused.plan.pausedAt

    const again = await upsertFollowUpPlan(db, SEED_USER_ID, {
      planKey: 'general',
      owner: paused.plan.owner,
      channel: paused.plan.channel,
      cadenceDays: paused.plan.cadenceDays,
      contentItems: paused.plan.contentItems,
      nextDueDate: paused.plan.nextDueDate,
    })
    expect(again.action).toBe('unchanged')
    expect(again.plan.status).toBe('paused')
    expect(again.plan.pausedAt).toEqual(pausedAt)
  })

  it('ended 计划仅改内容仍为 ended，endedAt 保留；ended→active 被拒', async () => {
    const ended = await setFollowUpPlanStatus(db, {
      userId: SEED_USER_ID,
      planKey: 'general',
      status: 'ended',
    })
    expect(ended.plan.status).toBe('ended')
    const endedAt = ended.plan.endedAt

    const changed = await upsertFollowUpPlan(db, SEED_USER_ID, {
      planKey: 'general',
      owner: ended.plan.owner,
      channel: ended.plan.channel,
      cadenceDays: ended.plan.cadenceDays,
      contentItems: [...ended.plan.contentItems, 'weight'],
      nextDueDate: ended.plan.nextDueDate,
    })
    expect(changed.action).toBe('updated')
    expect(changed.plan.status).toBe('ended')
    expect(changed.plan.endedAt).toEqual(endedAt)
    expect(changed.plan.revision).toBe(ended.plan.revision + 1)

    await expect(
      setFollowUpPlanStatus(db, {
        userId: SEED_USER_ID,
        planKey: 'general',
        status: 'active',
      }),
    ).rejects.toThrow(/非法状态迁移/)

    await expect(
      upsertFollowUpPlan(db, SEED_USER_ID, {
        planKey: 'general',
        status: 'active',
        owner: ended.plan.owner,
        channel: ended.plan.channel,
        cadenceDays: ended.plan.cadenceDays,
        contentItems: ['adherence'],
      }),
    ).rejects.toThrow(/非法状态迁移/)
  })
})

describe('DATA-01 schema 默认值与 0007 迁移一致', () => {
  it('content_items / answers 的库默认值为空数组', async () => {
    const rows = await db.execute(
      sql`select table_name, column_name, column_default from information_schema.columns
          where (table_name = 'follow_up_plans' and column_name = 'content_items')
             or (table_name = 'follow_up_records' and column_name = 'answers')`,
    )
    expect(rows.rows).toHaveLength(2)
    for (const row of rows.rows) {
      expect(String((row as { column_default: string }).column_default)).toContain("'[]'::jsonb")
    }
  })

  it('省略该字段插入时落为 []', async () => {
    const plan = await db.execute(
      sql`insert into follow_up_plans (user_id, plan_key, owner, channel, cadence_days)
          values ('u-default', 'general', 'agent', 'in_app', 30)
          returning id, content_items`,
    )
    const planRow = plan.rows[0] as { id: number; content_items: unknown }
    expect(planRow.content_items).toEqual([])

    const record = await db.execute(
      sql`insert into follow_up_records (user_id, plan_id, due_date, status)
          values ('u-default', ${planRow.id}, '2026-12-31', 'pending')
          returning answers`,
    )
    expect((record.rows[0] as { answers: unknown }).answers).toEqual([])
  })
})

describe('DATA-01 并发调用幂等', () => {
  // PGlite 不支持同目录多连接并发（WASM 会中止）；真实双连接 10 并发在
  // `npm run verify:pg` 的「DATA-01 并发」三项中覆盖，这里验证单连接并发调用不重复落行。
  it('10 并发同键标签导入全部成功且只落 1 行', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        importChronicTags(db, 'u-conc', [
          { tag: 'copd', status: 'candidate', source: 'self_report' },
        ]),
      ),
    )
    expect(results).toHaveLength(10)
    const rows = await db.execute(
      sql`select count(*)::int as n from chronic_tags where user_id = 'u-conc'`,
    )
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1)
  })

  it('10 并发同键计划/随访记录写入全部成功且各只落 1 行', async () => {
    const planResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        upsertFollowUpPlan(db, 'u-conc', {
          planKey: 'general',
          owner: 'agent',
          channel: 'in_app',
          cadenceDays: 30,
          contentItems: ['adherence', 'symptoms'],
        }),
      ),
    )
    expect(planResults).toHaveLength(10)
    const planId = planResults[0]!.plan.id

    const recordResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        saveFollowUpRecord(db, {
          userId: 'u-conc',
          planId,
          dueDate: '2026-12-31',
          status: 'pending',
          answers: [],
        }),
      ),
    )
    expect(recordResults).toHaveLength(10)

    const plans = await db.execute(
      sql`select count(*)::int as n from follow_up_plans where user_id = 'u-conc'`,
    )
    expect(Number((plans.rows[0] as { n: number }).n)).toBe(1)
    const records = await db.execute(
      sql`select count(*)::int as n from follow_up_records where plan_id = ${planId}`,
    )
    expect(Number((records.rows[0] as { n: number }).n)).toBe(1)
  })
})
