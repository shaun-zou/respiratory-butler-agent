/**
 * DATA-03：生活方式 P1 数据模型（迁移 / 回滚 / 因素 / 计划 / 微任务 / 打卡 / 归因）。
 *
 * 覆盖验收：迁移前滚与回滚可执行、五张表与唯一索引就绪、无身份字段、
 * 幂等与并发同键收敛、计划与微任务状态机、缺失写 null、FR-LIFE-01~13 字段可映射。
 * 本层不涉及任何医学判定、疗效承诺或界面文案。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/pg-core'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb, type Db } from '@/lib/db/client'
import { SEED_USER_ID } from '@/lib/db/seed'
import { lifestylePlans, lifestyleTasks } from '@/lib/db/schema'
import {
  listLifestyleFactors,
  listLifestyleFactorsByRole,
  saveLifestyleFactors,
} from '@/lib/lifestyle/factors'
import {
  listLifestylePlans,
  listLifestyleTasksByPlan,
  loadLifestylePlanBundle,
  restoreLifestylePlanRevision,
  saveLifestylePlan,
  setLifestylePlanStatus,
  setLifestyleTaskStatus,
} from '@/lib/lifestyle/plans'
import {
  listLifestyleCheckins,
  listLifestyleCheckinsByPlan,
  recordLifestyleCheckin,
} from '@/lib/lifestyle/checkins'
import {
  listLifestyleAttributions,
  lifestyleAttributionKey,
  saveLifestyleAttribution,
} from '@/lib/lifestyle/attributions'
import { listWeightSeries, recordWeight } from '@/lib/lifestyle/weights'

const LIFESTYLE_TABLES = [
  'lifestyle_factors',
  'lifestyle_plans',
  'lifestyle_tasks',
  'lifestyle_checkins',
  'lifestyle_attributions',
]
const WEIGHT_TABLE = 'lifestyle_weight_records'

const UP_SQL = 'drizzle/0011_lifestyle_domain.sql'
const DOWN_SQL = 'drizzle/rollback/0011_lifestyle_domain.down.sql'
const WEIGHT_UP_SQL = 'drizzle/0012_lifestyle_weight.sql'
const WEIGHT_DOWN_SQL = 'drizzle/rollback/0012_lifestyle_weight.down.sql'

let db: Db
let close: () => Promise<void>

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

async function tableNames(target: Db, filter?: string[]): Promise<string[]> {
  const rows = await target.execute(
    sql`select table_name from information_schema.tables where table_schema = 'public'`,
  )
  const names = rows.rows.map((r) => String((r as { table_name: string }).table_name))
  return filter ? names.filter((n) => filter.includes(n)) : names
}

async function indexDefs(target: Db, tables: string[]): Promise<string[]> {
  const rows = await target.execute(
    sql`select tablename, indexname, indexdef from pg_indexes
        where tablename in ('lifestyle_factors','lifestyle_plans','lifestyle_tasks','lifestyle_checkins','lifestyle_attributions','lifestyle_weight_records')`,
  )
  return rows.rows
    .map((r) => {
      const row = r as { tablename: string; indexname: string; indexdef: string }
      return `${row.indexname}:${row.indexdef}`
    })
    .filter((d) => tables.some((t) => d.includes(`ON public.${t}`) || d.includes(`on ${t}`)))
}

function hasUnique(defs: string[], index: string): boolean {
  return defs.some((d) => d.startsWith(`${index}:`) && /unique/i.test(d))
}

/** drizzle 会把底层错误包在 cause 里；统一取出后断言，避免只看 "Failed query" */
async function expectDbFailure(fn: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  try {
    await fn()
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } }
    const text = `${err.message ?? ''} ${err.cause?.message ?? ''} ${String(e)}`
    expect(text).toMatch(pattern)
    return
  }
  throw new Error(`期望数据库报错，但执行成功：${pattern}`)
}

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
})

afterAll(async () => {
  await close()
})

describe('DATA-03 迁移：前滚', () => {
  it('生活方式六表就绪，且不影响既有表', async () => {
    const names = await tableNames(db)
    for (const table of [...LIFESTYLE_TABLES, WEIGHT_TABLE]) expect(names).toContain(table)
    expect(names).toContain('telemetry_segments')
    expect(names).toContain('chronic_tags')
    expect(names).toContain('reminder_dispatch_records')
  })

  it('关键唯一索引存在：因素 / 计划 / 微任务 / 打卡 / 归因 / 体重', async () => {
    const defs = await indexDefs(db, [...LIFESTYLE_TABLES, WEIGHT_TABLE])
    expect(hasUnique(defs, 'lifestyle_factor_user_factor')).toBe(true)
    expect(hasUnique(defs, 'lifestyle_plan_user_week')).toBe(true)
    expect(hasUnique(defs, 'lifestyle_task_plan_revision_key')).toBe(true)
    expect(hasUnique(defs, 'lifestyle_checkin_task_date')).toBe(true)
    expect(hasUnique(defs, 'lifestyle_attribution_key')).toBe(true)
    expect(hasUnique(defs, 'lifestyle_weight_user_date_source')).toBe(true)
  })

  it('schema 声明与迁移 CHECK 逐字一致（防止 db:push 丢约束）', async () => {
    const planChecks = getTableConfig(lifestylePlans).checks.map((c) => c.name)
    const taskChecks = getTableConfig(lifestyleTasks).checks.map((c) => c.name)
    expect(planChecks).toContain('lifestyle_plan_task_count_check')
    expect(planChecks).toContain('lifestyle_plan_ability_level_check')
    expect(taskChecks).toContain('lifestyle_task_ability_level_check')

    const upSql = readFileSync(UP_SQL, 'utf8')
    for (const name of [
      'lifestyle_plan_task_count_check',
      'lifestyle_plan_ability_level_check',
      'lifestyle_task_ability_level_check',
    ]) {
      expect(upSql).toContain(name)
    }

    const weightSql = readFileSync(WEIGHT_UP_SQL, 'utf8')
    expect(weightSql).toContain('lifestyle_weight_kg_check')
  })

  it('无身份字段列（无 PHI 明文外泄风险）', async () => {
    const rows = await db.execute(
      sql`select table_name, column_name from information_schema.columns
          where table_name in ('lifestyle_factors','lifestyle_plans','lifestyle_tasks','lifestyle_checkins','lifestyle_attributions','lifestyle_weight_records')`,
    )
    const columns = rows.rows.map((r) => String((r as { column_name: string }).column_name))
    for (const banned of ['name', 'phone', 'mobile', 'email', 'id_card', 'id_number', 'address']) {
      expect(columns).not.toContain(banned)
    }
  })

  it('计划 task_count 0..3 与能力级 1~3 的 CHECK 约束生效', async () => {
    const constraints = await db.execute(
      sql`select constraint_name from information_schema.table_constraints
          where table_name = 'lifestyle_plans' and constraint_type = 'CHECK'`,
    )
    const names = constraints.rows.map((r) => String((r as { constraint_name: string }).constraint_name))
    expect(names).toContain('lifestyle_plan_task_count_check')
    expect(names).toContain('lifestyle_plan_ability_level_check')

    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_plans (user_id, week_start, task_count)
              values ('u-check', '2026-12-21', 4)`,
        ),
      /lifestyle_plan_task_count_check|check constraint/i,
    )

    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_plans (user_id, week_start, ability_level)
              values ('u-check', '2026-12-22', 4)`,
        ),
      /lifestyle_plan_ability_level_check|check constraint/i,
    )

    const weightConstraints = await db.execute(
      sql`select constraint_name from information_schema.table_constraints
          where table_name = 'lifestyle_weight_records' and constraint_type = 'CHECK'`,
    )
    expect(
      weightConstraints.rows.map((r) => String((r as { constraint_name: string }).constraint_name)),
    ).toContain('lifestyle_weight_kg_check')
    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_weight_records (user_id, measured_date, weight_kg, source)
              values ('u-check', '2026-12-21', 0, 'manual')`,
        ),
      /lifestyle_weight_kg_check|check constraint/i,
    )
  })

  it('默认值与缺失口径：observation_factors=[]、task_count=0、not_causal=true', async () => {
    const plan = await db.execute(
      sql`insert into lifestyle_plans (user_id, week_start) values ('u-default', '2026-12-21')
          returning status, observation_factors, task_count, primary_factor, ability_level, previous_snapshot`,
    )
    const row = plan.rows[0] as {
      status: string
      observation_factors: unknown
      task_count: number
      primary_factor: string | null
      ability_level: number | null
      previous_snapshot: unknown
    }
    expect(row.status).toBe('active')
    expect(row.observation_factors).toEqual([])
    expect(row.task_count).toBe(0)
    expect(row.primary_factor).toBeNull()
    expect(row.ability_level).toBeNull()
    expect(row.previous_snapshot).toBeNull()

    const attribution = await db.execute(
      sql`insert into lifestyle_attributions (user_id, factor, period_start, period_end, attribution_key)
          values ('u-default', 'position', '2026-12-01', '2026-12-14', 'u-default|position|2026-12-01|2026-12-14')
          returning not_causal, revision, sample_nights, confounders, conclusion`,
    )
    const attr = attribution.rows[0] as {
      not_causal: boolean
      revision: number
      sample_nights: number | null
      confounders: unknown
      conclusion: string | null
    }
    expect(attr.not_causal).toBe(true)
    expect(attr.revision).toBe(1)
    expect(attr.sample_nights).toBeNull()
    expect(attr.confounders).toBeNull()
    expect(attr.conclusion).toBeNull()
  })

  it('重复执行迁移安全（同一数据目录二次打开不报错）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'data03-migrate-'))
    try {
      const first = await createDb({ dataDir: dir, migrateOnCreate: true })
      await first.client.close()
      const second = await createDb({ dataDir: dir, migrateOnCreate: true })
      const names = await tableNames(second.db)
      await second.client.close()
      for (const table of [...LIFESTYLE_TABLES, WEIGHT_TABLE]) expect(names).toContain(table)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('DATA-03 迁移：回滚演练', () => {
  it('down 0012 → 0011 删六表，up 0011 → 0012 可重放恢复且可写入', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'data03-rollback-'))
    const created = await createDb({ dataDir: dir, migrateOnCreate: true })
    try {
      expect(await tableNames(created.db, [...LIFESTYLE_TABLES, WEIGHT_TABLE])).toEqual(
        expect.arrayContaining([...LIFESTYLE_TABLES, WEIGHT_TABLE]),
      )

      await runStatements(created.db, WEIGHT_DOWN_SQL)
      expect(await tableNames(created.db)).not.toContain(WEIGHT_TABLE)

      await runStatements(created.db, DOWN_SQL)
      const afterDown = await tableNames(created.db)
      for (const table of LIFESTYLE_TABLES) expect(afterDown).not.toContain(table)
      expect(afterDown).toContain('telemetry_segments')

      await runStatements(created.db, UP_SQL)
      const afterUp = await tableNames(created.db)
      for (const table of LIFESTYLE_TABLES) expect(afterUp).toContain(table)
      expect(afterUp).not.toContain(WEIGHT_TABLE)

      await runStatements(created.db, WEIGHT_UP_SQL)
      expect(await tableNames(created.db)).toContain(WEIGHT_TABLE)

      // 重放后仍可写入，证明结构与索引完整
      const factors = await saveLifestyleFactors(created.db, 'u-rollback', [
        {
          factor: 'position',
          role: 'primary',
          signal: 'present',
          evidenceNights: 4,
          actionable: true,
          rank: 1,
          selectionReason: '仰卧段事件更多',
          source: 'device',
        },
      ])
      expect(factors.counts.primary).toBe(1)
      const weight = await recordWeight(created.db, {
        userId: 'u-rollback',
        measuredDate: '2026-12-21',
        weightKg: 80.5,
        source: 'manual',
      })
      expect(weight.action).toBe('inserted')
    } finally {
      await created.client.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('DATA-03 因素：缺失 null、唯一主攻与幂等', () => {
  const userId = 'u-life-factors'

  it('六类因素可写入；未评估字段一律 null，不写 0 / false / 空串', async () => {
    const result = await saveLifestyleFactors(db, userId, [
      {
        factor: 'weight',
        role: 'primary',
        signal: 'present',
        evidenceNights: 5,
        actionable: true,
        rank: 1,
        selectionReason: '体重与事件指数同期上升',
        source: 'mixed',
      },
      { factor: 'position', role: 'observation', signal: 'present', evidenceNights: 3, actionable: true, rank: 2 },
      { factor: 'alcohol_sedative', role: 'observation', signal: 'insufficient' },
      { factor: 'congestion_allergy', role: 'not_selected' },
      { factor: 'sleep_regularity', role: 'not_selected', evidenceNights: null },
      { factor: 'exercise_timing', role: 'not_selected', actionable: null },
    ])
    expect(result.inserted).toBe(6)
    expect(result.counts).toEqual({ primary: 1, observation: 2, not_selected: 3, excluded: 0 })

    const rows = await listLifestyleFactors(db, userId)
    expect(rows).toHaveLength(6)
    const weight = rows.find((r) => r.factor === 'weight')!
    expect(weight.signal).toBe('present')
    expect(weight.evidenceNights).toBe(5)
    expect(weight.rank).toBe(1)
    expect(weight.doctorPriority).toBe(false)

    const congestion = rows.find((r) => r.factor === 'congestion_allergy')!
    expect(congestion.signal).toBeNull()
    expect(congestion.evidenceNights).toBeNull()
    expect(congestion.actionable).toBeNull()
    expect(congestion.rank).toBeNull()
    expect(congestion.selectionReason).toBeNull()
    expect(congestion.source).toBeNull()
    expect(congestion.excludedUntil).toBeNull()
  })

  it('重复导入同内容幂等：不新增、不改 updatedAt', async () => {
    const before = await listLifestyleFactors(db, userId)
    const updatedAt = new Map(before.map((r) => [r.factor, r.updatedAt.getTime()]))
    const result = await saveLifestyleFactors(db, userId, [
      {
        factor: 'weight',
        role: 'primary',
        signal: 'present',
        evidenceNights: 5,
        actionable: true,
        rank: 1,
        selectionReason: '体重与事件指数同期上升',
        source: 'mixed',
      },
    ])
    expect(result.inserted).toBe(0)
    expect(result.updated).toBe(0)
    expect(result.unchanged).toBe(1)
    const after = await listLifestyleFactors(db, userId)
    expect(after.find((r) => r.factor === 'weight')!.updatedAt.getTime()).toBe(
      updatedAt.get('weight')!,
    )
  })

  it('写入新主攻时旧主攻自动降为 not_selected，库内始终只有一个主攻', async () => {
    const result = await saveLifestyleFactors(db, userId, [
      {
        factor: 'alcohol_sedative',
        role: 'primary',
        signal: 'present',
        evidenceNights: 4,
        actionable: true,
        rank: 1,
        selectionReason: '有记录的饮酒夜事件指数更高',
        source: 'self_report',
      },
    ])
    expect(result.counts.primary).toBe(1)
    const primaries = await listLifestyleFactorsByRole(db, userId, 'primary')
    expect(primaries.map((r) => r.factor)).toEqual(['alcohol_sedative'])
    const weight = (await listLifestyleFactors(db, userId)).find((r) => r.factor === 'weight')!
    expect(weight.role).toBe('not_selected')
  })

  it('用户明确拒绝写 excluded 并保留截止日与原因', async () => {
    await saveLifestyleFactors(db, userId, [
      {
        factor: 'weight',
        role: 'excluded',
        excludedUntil: '2027-03-31',
        excludedReason: '用户明确不愿减重',
      },
    ])
    const weight = (await listLifestyleFactors(db, userId)).find((r) => r.factor === 'weight')!
    expect(weight.role).toBe('excluded')
    expect(weight.excludedUntil).toBe('2027-03-31')
    expect(weight.excludedReason).toBe('用户明确不愿减重')
  })

  it('校验：一次两个主攻 / 超过 2 个观察项 / evidenceNights=0 / 未知因素', async () => {
    await expect(
      saveLifestyleFactors(db, userId, [
        { factor: 'position', role: 'primary' },
        { factor: 'weight', role: 'primary' },
      ]),
    ).rejects.toThrow(/主攻因素最多 1 个/)

    await expect(
      saveLifestyleFactors(db, userId, [
        { factor: 'position', role: 'observation' },
        { factor: 'weight', role: 'observation' },
        { factor: 'congestion_allergy', role: 'observation' },
      ]),
    ).rejects.toThrow(/观察项最多 2 个/)

    await expect(
      saveLifestyleFactors(db, userId, [
        { factor: 'position', role: 'observation', evidenceNights: 0 },
      ]),
    ).rejects.toThrow(/正整数或 null/)

    await expect(
      saveLifestyleFactors(db, userId, [
        { factor: 'asthma' as never, role: 'observation' },
      ]),
    ).rejects.toThrow(/未知的生活方式因素/)
  })

  it('10 并发同键写入全部成功且只落 1 行', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        saveLifestyleFactors(db, 'u-life-conc-factor', [
          { factor: 'position', role: 'observation', signal: 'present', evidenceNights: 3 },
        ]),
      ),
    )
    expect(results).toHaveLength(10)
    const rows = await db.execute(
      sql`select count(*)::int as n from lifestyle_factors where user_id = 'u-life-conc-factor'`,
    )
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1)
  })
})

describe('DATA-03 计划与微任务：状态机、≤3 约束与回放', () => {
  const userId = 'u-life-plan'
  const week = '2026-12-21'

  async function createPlan() {
    return saveLifestylePlan(db, userId, {
      weekStart: week,
      status: 'active',
      primaryFactor: 'position',
      observationFactors: ['weight', 'alcohol_sedative'],
      selectionReason: '侧卧占比低且仰卧段事件更多',
      parkedNote: '其他因素这周先不动',
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前把枕头换成靠背垫',
          abilityLevel: 1,
          estimatedMinutes: 2,
          timeAnchor: 'before_bed',
          completionStandard: '靠背垫放到背后即可',
          fallbackAction: '只在入睡前 30 分钟侧卧',
          requiresItems: true,
          itemType: '靠背垫',
          libraryTaskKey: 'position-l1',
        },
        {
          taskKey: 'position-l2',
          factor: 'position',
          actionText: '前 2 小时侧卧',
          abilityLevel: 2,
          estimatedMinutes: 2,
          timeAnchor: 'after_device_off',
          completionStandard: '摘机后 2 小时内保持侧卧',
          fallbackAction: '做不到时只做前 30 分钟',
          requiresItems: false,
          libraryTaskKey: 'position-l2',
        },
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '固定晚餐时间',
          abilityLevel: 1,
          estimatedMinutes: 1,
          timeAnchor: 'after_dinner',
          completionStandard: '晚餐时间与昨天相差不超过 30 分钟',
          fallbackAction: '只记录晚餐时间',
          requiresItems: false,
          libraryTaskKey: 'weight-l1',
        },
      ],
    })
  }

  it('新建计划：revision=1、task_count=3、previous_snapshot=null', async () => {
    const created = await createPlan()
    expect(created.action).toBe('inserted')
    expect(created.plan.revision).toBe(1)
    expect(created.plan.taskCount).toBe(3)
    expect(created.plan.previousSnapshot).toBeNull()
    expect(created.tasks).toHaveLength(3)
    expect(created.plan.primaryFactor).toBe('position')
    expect(created.plan.observationFactors).toEqual(['weight', 'alcohol_sedative'])
  })

  it('重复写入同内容幂等：不升 revision、任务 id 不变', async () => {
    const before = await loadLifestylePlanBundle(db, { userId, weekStart: week })
    const again = await createPlan()
    expect(again.action).toBe('unchanged')
    expect(again.plan.revision).toBe(1)
    expect(again.tasks.map((t) => t.id)).toEqual(before!.currentTasks.map((t) => t.id))
  })

  it('仅观察计划：主攻 / 理由 / 能力级为 null，task_count=0 是真实计数', async () => {
    const created = await saveLifestylePlan(db, 'u-life-observe', {
      weekStart: '2026-12-21',
      primaryFactor: null,
      observationFactors: [],
      selectionReason: null,
      parkedNote: null,
      abilityLevel: null,
      tasks: [],
    })
    expect(created.plan.primaryFactor).toBeNull()
    expect(created.plan.selectionReason).toBeNull()
    expect(created.plan.abilityLevel).toBeNull()
    expect(created.plan.taskCount).toBe(0)
  })

  it('校验：微任务 >3、taskKey 重复、能力级越界、时间锚点未知、观察项 >2', async () => {
    const baseTask = {
      taskKey: 't1',
      factor: 'position' as const,
      actionText: '侧卧',
    }
    await expect(
      saveLifestylePlan(db, 'u-life-invalid', {
        weekStart: '2026-12-21',
        tasks: [baseTask, { ...baseTask, taskKey: 't2' }, { ...baseTask, taskKey: 't3' }, { ...baseTask, taskKey: 't4' }],
      }),
    ).rejects.toThrow(/不能超过 3 个/)

    await expect(
      saveLifestylePlan(db, 'u-life-invalid', {
        weekStart: '2026-12-21',
        tasks: [baseTask, { ...baseTask }],
      }),
    ).rejects.toThrow(/taskKey 重复/)

    await expect(
      saveLifestylePlan(db, 'u-life-invalid', {
        weekStart: '2026-12-21',
        tasks: [{ ...baseTask, abilityLevel: 4 }],
      }),
    ).rejects.toThrow(/1~3/)

    await expect(
      saveLifestylePlan(db, 'u-life-invalid', {
        weekStart: '2026-12-21',
        tasks: [{ ...baseTask, timeAnchor: 'midnight' as never }],
      }),
    ).rejects.toThrow(/时间锚点/)

    await expect(
      saveLifestylePlan(db, 'u-life-invalid', {
        weekStart: '2026-12-21',
        observationFactors: ['weight', 'position', 'congestion_allergy'],
        tasks: [],
      }),
    ).rejects.toThrow(/观察项最多 2 个/)
  })

  it('内容变更必须说明原因；升 revision、旧任务 retired、历史打卡不被覆盖', async () => {
    const before = await loadLifestylePlanBundle(db, { userId, weekStart: week })
    const oldTask = before!.currentTasks.find((t) => t.taskKey === 'position-l1')!
    const checkin = await recordLifestyleCheckin(db, {
      userId,
      taskId: oldTask.id,
      checkinDate: '2026-12-21',
      status: 'done',
      evidenceStatus: 'consistent',
      feedback: '昨晚侧卧占 47%，比上周高 12 个点',
    })
    expect(checkin.action).toBe('inserted')

    await expect(
      saveLifestylePlan(db, userId, {
        weekStart: week,
        primaryFactor: 'position',
        observationFactors: ['weight', 'alcohol_sedative'],
        selectionReason: '侧卧占比低且仰卧段事件更多',
        parkedNote: '其他因素这周先不动',
        abilityLevel: 1,
        tasks: [
          {
            taskKey: 'position-l1',
            factor: 'position',
            actionText: '睡前把枕头换成靠背垫（更小版本）',
            abilityLevel: 1,
            estimatedMinutes: 2,
            timeAnchor: 'before_bed',
          },
        ],
      }),
    ).rejects.toThrow(/adjustmentReason/)

    const changed = await saveLifestylePlan(db, userId, {
      weekStart: week,
      primaryFactor: 'position',
      observationFactors: ['weight', 'alcohol_sedative'],
      selectionReason: '侧卧占比低且仰卧段事件更多',
      parkedNote: '其他因素这周先不动',
      abilityLevel: 1,
      adjustmentReason: '上周完成率 <30%，本周只保留 1 个更小任务',
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前把枕头换成靠背垫（更小版本）',
          abilityLevel: 1,
          estimatedMinutes: 2,
          timeAnchor: 'before_bed',
          completionStandard: '靠背垫放到背后即可',
          fallbackAction: '只在入睡前 30 分钟侧卧',
          requiresItems: true,
          itemType: '靠背垫',
          libraryTaskKey: 'position-l1',
        },
      ],
    })
    expect(changed.action).toBe('updated')
    expect(changed.plan.revision).toBe(2)
    expect(changed.plan.taskCount).toBe(1)
    expect(changed.plan.previousSnapshot?.revision).toBe(1)
    expect(changed.plan.previousSnapshot?.taskCount).toBe(3)

    const oldTasks = await listLifestyleTasksByPlan(db, changed.plan.id, 1)
    expect(oldTasks.every((t) => t.status === 'retired')).toBe(true)
    const bundle = await loadLifestylePlanBundle(db, { userId, weekStart: week })
    expect(bundle!.checkins).toHaveLength(1)
    expect(bundle!.checkins[0]!.taskId).toBe(oldTask.id)
    expect(bundle!.tasks.filter((t) => t.planRevision === 1)).toHaveLength(3)
    expect(bundle!.tasks.filter((t) => t.planRevision === 2)).toHaveLength(1)
  })

  it('仅状态变化不升 revision、任务不动；paused→active 恢复并清空 pausedAt', async () => {
    const paused = await setLifestylePlanStatus(db, {
      userId,
      weekStart: week,
      status: 'paused',
      reason: '用户要求暂停一周',
    })
    expect(paused.action).toBe('updated')
    expect(paused.plan.status).toBe('paused')
    expect(paused.plan.revision).toBe(2)
    expect(paused.plan.pausedAt).toBeInstanceOf(Date)

    const tasksBefore = await listLifestyleTasksByPlan(db, paused.plan.id, 2)
    const resumed = await setLifestylePlanStatus(db, {
      userId,
      weekStart: week,
      status: 'active',
    })
    expect(resumed.plan.status).toBe('active')
    expect(resumed.plan.pausedAt).toBeNull()
    expect(resumed.plan.revision).toBe(2)
    const tasksAfter = await listLifestyleTasksByPlan(db, paused.plan.id, 2)
    expect(tasksAfter.map((t) => t.id)).toEqual(tasksBefore.map((t) => t.id))
  })

  it('一键恢复上一版本：新 revision 写回旧内容，当前状态保持不变', async () => {
    const restored = await restoreLifestylePlanRevision(db, { userId, weekStart: week })
    expect(restored.action).toBe('updated')
    expect(restored.plan.revision).toBe(3)
    expect(restored.plan.abilityLevel).toBe(1)
    expect(restored.plan.taskCount).toBe(3)
    expect(restored.plan.previousSnapshot?.revision).toBe(2)
    expect(restored.tasks).toHaveLength(3)
    expect(restored.tasks.every((t) => t.status === 'active')).toBe(true)
    expect(restored.tasks.some((t) => t.actionText === '固定晚餐时间')).toBe(true)
  })

  it('微任务状态机：active↔paused、retired 终态；locked 可锁定', async () => {
    const plan = (await loadLifestylePlanBundle(db, { userId, weekStart: week }))!
    const task = plan.currentTasks[0]!

    const paused = await setLifestyleTaskStatus(db, {
      userId,
      taskId: task.id,
      status: 'paused',
      locked: true,
    })
    expect(paused.task.status).toBe('paused')
    expect(paused.task.locked).toBe(true)

    const resumed = await setLifestyleTaskStatus(db, {
      userId,
      taskId: task.id,
      status: 'active',
    })
    expect(resumed.task.status).toBe('active')
    expect(resumed.task.locked).toBe(true)

    const retired = await setLifestyleTaskStatus(db, {
      userId,
      taskId: task.id,
      status: 'retired',
    })
    expect(retired.task.status).toBe('retired')

    await expect(
      setLifestyleTaskStatus(db, { userId, taskId: task.id, status: 'active' }),
    ).rejects.toThrow(/非法状态迁移/)
  })

  it('计划状态机：completed → ended，ended 为终态且不能恢复', async () => {
    const weekEnded = '2026-12-28'
    const created = await saveLifestylePlan(db, 'u-life-ended', {
      weekStart: weekEnded,
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 1,
        },
      ],
    })
    expect(created.action).toBe('inserted')
    const completed = await setLifestylePlanStatus(db, {
      userId: 'u-life-ended',
      weekStart: weekEnded,
      status: 'completed',
    })
    expect(completed.plan.completedAt).toBeInstanceOf(Date)
    const ended = await setLifestylePlanStatus(db, {
      userId: 'u-life-ended',
      weekStart: weekEnded,
      status: 'ended',
    })
    expect(ended.plan.endedAt).toBeInstanceOf(Date)
    expect(ended.plan.completedAt).toBeInstanceOf(Date)

    // P2-2：ended 同时冻结内容，只允许原样 unchanged
    const unchanged = await saveLifestylePlan(db, 'u-life-ended', {
      weekStart: weekEnded,
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 1,
        },
      ],
    })
    expect(unchanged.action).toBe('unchanged')
    await expect(
      saveLifestylePlan(db, 'u-life-ended', {
        weekStart: weekEnded,
        primaryFactor: 'position',
        observationFactors: [],
        abilityLevel: 1,
        adjustmentReason: '结束后不应再改内容',
        tasks: [
          {
            taskKey: 'position-l1',
            factor: 'position',
            actionText: '结束后不应再改内容',
            abilityLevel: 1,
          },
        ],
      }),
    ).rejects.toThrow(/已冻结/)
    await expect(
      setLifestylePlanStatus(db, {
        userId: 'u-life-ended',
        weekStart: weekEnded,
        status: 'ended',
        reason: '结束后不应再改原因',
      }),
    ).rejects.toThrow(/已冻结/)

    await expect(
      setLifestylePlanStatus(db, {
        userId: 'u-life-ended',
        weekStart: weekEnded,
        status: 'active',
      }),
    ).rejects.toThrow(/非法状态迁移/)
    await expect(
      restoreLifestylePlanRevision(db, { userId: 'u-life-ended', weekStart: weekEnded }),
    ).rejects.toThrow(/已结束/)
  })

  it('P2-3：显式 status 省略 statusReason 保留原原因，显式 null 才清空', async () => {
    const userId = 'u-life-reason'
    const weekStart = '2026-12-21'
    await saveLifestylePlan(db, userId, { weekStart, tasks: [] })
    const paused = await setLifestylePlanStatus(db, {
      userId,
      weekStart,
      status: 'paused',
      reason: '感冒恢复期',
    })
    expect(paused.plan.statusReason).toBe('感冒恢复期')

    const viaSave = await saveLifestylePlan(db, userId, {
      weekStart,
      status: 'paused',
      tasks: [],
    })
    expect(viaSave.action).toBe('unchanged')
    expect(viaSave.plan.statusReason).toBe('感冒恢复期')

    const viaSet = await setLifestylePlanStatus(db, {
      userId,
      weekStart,
      status: 'paused',
    })
    expect(viaSet.action).toBe('unchanged')
    expect(viaSet.plan.statusReason).toBe('感冒恢复期')

    const cleared = await setLifestylePlanStatus(db, {
      userId,
      weekStart,
      status: 'paused',
      reason: null,
    })
    expect(cleared.action).toBe('updated')
    expect(cleared.plan.statusReason).toBeNull()
  })

  it('P2-1 契约基线：locked 任务不自动跨 revision，BE-07 必须显式带入', async () => {
    const userId = 'u-life-locked'
    const weekStart = '2026-12-21'
    const created = await saveLifestylePlan(db, userId, {
      weekStart,
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 1,
          locked: true,
        },
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '固定晚餐时间',
          abilityLevel: 1,
        },
      ],
    })
    expect(created.tasks.find((t) => t.taskKey === 'position-l1')?.locked).toBe(true)

    // 改版时 BE-07 未带入 locked 任务：数据层按输入写新 revision，旧任务 retired
    const withoutLocked = await saveLifestylePlan(db, userId, {
      weekStart,
      primaryFactor: 'weight',
      observationFactors: [],
      abilityLevel: 1,
      adjustmentReason: '改为主攻体重（示例：未带入 locked 任务）',
      tasks: [
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '固定晚餐时间',
          abilityLevel: 1,
        },
      ],
    })
    expect(withoutLocked.plan.revision).toBe(2)
    expect(withoutLocked.tasks.map((t) => t.taskKey)).toEqual(['weight-l1'])
    const oldLocked = (await listLifestyleTasksByPlan(db, created.plan.id, 1)).find(
      (t) => t.taskKey === 'position-l1',
    )!
    expect(oldLocked.status).toBe('retired')

    // BE-07 显式带入 locked 任务：新 revision 保留 locked 标记
    const withLocked = await saveLifestylePlan(db, userId, {
      weekStart,
      primaryFactor: 'weight',
      observationFactors: [],
      abilityLevel: 1,
      adjustmentReason: '恢复用户锁定的体位任务',
      tasks: [
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '固定晚餐时间',
          abilityLevel: 1,
        },
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 1,
          locked: true,
        },
      ],
    })
    expect(withLocked.plan.revision).toBe(3)
    expect(withLocked.tasks.find((t) => t.taskKey === 'position-l1')?.locked).toBe(true)
  })

  it('计划按周倒序列出', async () => {
    await saveLifestylePlan(db, 'u-life-list', {
      weekStart: '2026-12-14',
      tasks: [],
    })
    await saveLifestylePlan(db, 'u-life-list', {
      weekStart: '2026-12-21',
      tasks: [],
    })
    const plans = await listLifestylePlans(db, 'u-life-list')
    expect(plans.map((p) => p.weekStart)).toEqual(['2026-12-21', '2026-12-14'])
  })

  it('10 并发同键计划写入全部成功且只落 1 行', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        saveLifestylePlan(db, 'u-life-conc-plan', {
          weekStart: '2026-12-21',
          primaryFactor: 'position',
          observationFactors: [],
          tasks: [
            {
              taskKey: 'position-l1',
              factor: 'position',
              actionText: '睡前靠背垫',
              abilityLevel: 1,
            },
          ],
        }),
      ),
    )
    expect(results).toHaveLength(10)
    const plans = await db.execute(
      sql`select count(*)::int as n from lifestyle_plans where user_id = 'u-life-conc-plan'`,
    )
    expect(Number((plans.rows[0] as { n: number }).n)).toBe(1)
    const tasks = await db.execute(
      sql`select count(*)::int as n from lifestyle_tasks where user_id = 'u-life-conc-plan'`,
    )
    expect(Number((tasks.rows[0] as { n: number }).n)).toBe(1)
  })
})

describe('DATA-03 打卡：三态、幂等、更正与并发', () => {
  const userId = 'u-life-checkin'
  let taskId: number

  beforeAll(async () => {
    const created = await saveLifestylePlan(db, userId, {
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: [],
      tasks: [
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 1,
        },
      ],
    })
    taskId = created.tasks[0]!.id
  })

  it('首次打卡三态与反馈落库；未提供字段为 null', async () => {
    const first = await recordLifestyleCheckin(db, {
      userId,
      taskId,
      checkinDate: '2026-12-21',
      status: 'done',
      evidenceStatus: 'consistent',
      feedback: '昨晚侧卧占 47%，比上周高 12 个点',
    })
    expect(first.action).toBe('inserted')
    expect(first.checkin.status).toBe('done')
    expect(first.checkin.planId).toBeGreaterThan(0)
    expect(first.checkin.note).toBeNull()

    const alternative = await recordLifestyleCheckin(db, {
      userId,
      taskId,
      checkinDate: '2026-12-22',
      status: 'alternative',
      note: '换成身体贴枕',
    })
    expect(alternative.checkin.status).toBe('alternative')
    expect(alternative.checkin.note).toBe('换成身体贴枕')
    expect(alternative.checkin.evidenceStatus).toBeNull()
    expect(alternative.checkin.feedback).toBeNull()

    const notDone = await recordLifestyleCheckin(db, {
      userId,
      taskId,
      checkinDate: '2026-12-23',
      status: 'not_done',
      evidenceStatus: 'no_device_data',
      feedback: '已记录',
    })
    expect(notDone.checkin.status).toBe('not_done')
  })

  it('同状态重复提交 unchanged，id 与 createdAt 不变', async () => {
    const before = (await listLifestyleCheckins(db, userId)).find((c) => c.checkinDate === '2026-12-21')!
    const again = await recordLifestyleCheckin(db, {
      userId,
      taskId,
      checkinDate: '2026-12-21',
      status: 'done',
      evidenceStatus: 'consistent',
      feedback: '昨晚侧卧占 47%，比上周高 12 个点',
    })
    expect(again.action).toBe('unchanged')
    expect(again.checkin.id).toBe(before.id)
    expect(again.checkin.createdAt.getTime()).toBe(before.createdAt.getTime())
  })

  it('当天更正状态保留首次 createdAt，只更新 updatedAt', async () => {
    const before = (await listLifestyleCheckins(db, userId)).find((c) => c.checkinDate === '2026-12-21')!
    const corrected = await recordLifestyleCheckin(db, {
      userId,
      taskId,
      checkinDate: '2026-12-21',
      status: 'not_done',
      evidenceStatus: 'mismatch',
      feedback: '设备显示仰卧居多，以设备数据为准',
    })
    expect(corrected.action).toBe('updated')
    expect(corrected.checkin.id).toBe(before.id)
    expect(corrected.checkin.status).toBe('not_done')
    expect(corrected.checkin.evidenceStatus).toBe('mismatch')
    expect(corrected.checkin.createdAt.getTime()).toBe(before.createdAt.getTime())
    expect(corrected.checkin.updatedAt.getTime()).toBeGreaterThanOrEqual(before.updatedAt.getTime())
  })

  it('唯一索引拦截同任务同日重复行；不属于该用户的微任务拒绝', async () => {
    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_checkins (user_id, plan_id, task_id, checkin_date, status)
              values (${userId}, 1, ${taskId}, '2026-12-21', 'done')`,
        ),
      /lifestyle_checkin_task_date|duplicate key|unique constraint/i,
    )

    await expect(
      recordLifestyleCheckin(db, {
        userId: 'u-other',
        taskId,
        checkinDate: '2026-12-24',
        status: 'done',
      }),
    ).rejects.toThrow(/不属于该用户/)

    await expect(
      recordLifestyleCheckin(db, {
        userId,
        taskId: 999999,
        checkinDate: '2026-12-24',
        status: 'done',
      }),
    ).rejects.toThrow(/微任务不存在/)

    await expect(
      recordLifestyleCheckin(db, {
        userId,
        taskId,
        checkinDate: '2026-02-31',
        status: 'done',
      }),
    ).rejects.toThrow(/checkinDate/)
  })

  it('按计划与用户查询打卡', async () => {
    const all = await listLifestyleCheckins(db, userId)
    expect(all.map((c) => c.checkinDate)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23'])
    const byPlan = await listLifestyleCheckinsByPlan(db, all[0]!.planId)
    expect(byPlan).toHaveLength(3)
  })

  it('10 并发同键打卡全部成功且只落 1 行', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        recordLifestyleCheckin(db, {
          userId,
          taskId,
          checkinDate: '2026-12-25',
          status: 'done',
        }),
      ),
    )
    expect(results).toHaveLength(10)
    const rows = await db.execute(
      sql`select count(*)::int as n from lifestyle_checkins
          where task_id = ${taskId} and checkin_date = '2026-12-25'`,
    )
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1)
    expect(results.filter((r) => r.action === 'inserted')).toHaveLength(1)
  })
})

describe('DATA-03 归因与复盘：三段对照、样本标注与 not_causal', () => {
  const userId = 'u-life-attr'

  const base = {
    userId,
    factor: 'position' as const,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-14',
  }

  it('三段对照、样本晚数与复盘建议落库；not_causal 固定 true', async () => {
    const saved = await saveLifestyleAttribution(db, {
      ...base,
      planId: null,
      execution: { checkinDays: 12, doneCount: 9, notDoneCount: 2, alternativeCount: 1 },
      intermediateMetrics: { sideSleepShare: 0.47, supineEventIndex: 2.1 },
      resultMetrics: { ahi: 6.8, leakP95: 18 },
      sampleNights: 7,
      executionWeeks: 2,
      comparable: true,
      confounders: ['感冒'],
      conclusion: 'observed',
      conclusionNote: '侧卧占比上升，整夜 AHI 下降；样本 7 晚，不构成因果结论',
      nextAction: 'continue',
      review: { completionRate: 0.75, effectiveTasks: ['position-l1'], ineffectiveTasks: [] },
    })
    expect(saved.action).toBe('inserted')
    expect(saved.attribution.notCausal).toBe(true)
    expect(saved.attribution.revision).toBe(1)
    expect(saved.attribution.sampleNights).toBe(7)
    expect(saved.attribution.confounders).toEqual(['感冒'])
    expect(saved.attribution.conclusion).toBe('observed')
  })

  it('重复写入同内容幂等；内容变化升 revision', async () => {
    const same = await saveLifestyleAttribution(db, {
      ...base,
      planId: null,
      execution: { checkinDays: 12, doneCount: 9, notDoneCount: 2, alternativeCount: 1 },
      intermediateMetrics: { sideSleepShare: 0.47, supineEventIndex: 2.1 },
      resultMetrics: { ahi: 6.8, leakP95: 18 },
      sampleNights: 7,
      executionWeeks: 2,
      comparable: true,
      confounders: ['感冒'],
      conclusion: 'observed',
      conclusionNote: '侧卧占比上升，整夜 AHI 下降；样本 7 晚，不构成因果结论',
      nextAction: 'continue',
      review: { completionRate: 0.75, effectiveTasks: ['position-l1'], ineffectiveTasks: [] },
    })
    expect(same.action).toBe('unchanged')
    expect(same.attribution.revision).toBe(1)

    const changed = await saveLifestyleAttribution(db, {
      ...base,
      planId: null,
      execution: { checkinDays: 12, doneCount: 9 },
      intermediateMetrics: { sideSleepShare: 0.47 },
      resultMetrics: { ahi: 7.1 },
      sampleNights: 5,
      executionWeeks: 2,
      comparable: false,
      confounders: ['感冒', '换面罩'],
      conclusion: 'cannot_attribute',
      conclusionNote: '同期存在多项混杂变化，本期无法单独归因',
      nextAction: 'pause',
      review: { completionRate: 0.75, confounders: ['感冒', '换面罩'] },
    })
    expect(changed.action).toBe('updated')
    expect(changed.attribution.revision).toBe(2)
    expect(changed.attribution.conclusion).toBe('cannot_attribute')
    expect(changed.attribution.nextAction).toBe('pause')
  })

  it('缺失字段一律 null：未记录指标、样本不足、未评估混杂', async () => {
    const saved = await saveLifestyleAttribution(db, {
      userId,
      factor: 'weight',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-14',
    })
    expect(saved.attribution.execution).toBeNull()
    expect(saved.attribution.intermediateMetrics).toBeNull()
    expect(saved.attribution.resultMetrics).toBeNull()
    expect(saved.attribution.sampleNights).toBeNull()
    expect(saved.attribution.executionWeeks).toBeNull()
    expect(saved.attribution.comparable).toBeNull()
    expect(saved.attribution.confounders).toBeNull()
    expect(saved.attribution.conclusion).toBeNull()
    expect(saved.attribution.nextAction).toBeNull()
    expect(saved.attribution.review).toBeNull()
    expect(saved.attribution.notCausal).toBe(true)
  })

  it('校验：样本晚数 0、周期倒置、未知结论、混杂项空串', async () => {
    await expect(
      saveLifestyleAttribution(db, { ...base, sampleNights: 0 }),
    ).rejects.toThrow(/正整数或 null/)

    await expect(
      saveLifestyleAttribution(db, {
        ...base,
        periodStart: '2026-12-14',
        periodEnd: '2026-12-01',
      }),
    ).rejects.toThrow(/不能晚于/)

    await expect(
      saveLifestyleAttribution(db, { ...base, conclusion: 'cured' as never }),
    ).rejects.toThrow(/归因结论/)

    await expect(
      saveLifestyleAttribution(db, { ...base, confounders: [''] }),
    ).rejects.toThrow(/非空字符串数组/)
  })

  it('唯一索引拦截同 attribution_key 重复行；10 并发只落 1 行', async () => {
    const key = `${userId}|position|2026-12-01|2026-12-14`
    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_attributions (user_id, factor, period_start, period_end, attribution_key)
              values (${userId}, 'position', '2026-12-01', '2026-12-14', ${key})`,
        ),
      /lifestyle_attribution_key|duplicate key|unique constraint/i,
    )

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        saveLifestyleAttribution(db, {
          userId: 'u-life-conc-attr',
          factor: 'position',
          periodStart: '2026-12-01',
          periodEnd: '2026-12-14',
          conclusion: 'insufficient_sample',
          sampleNights: 3,
        }),
      ),
    )
    expect(results).toHaveLength(10)
    const rows = await db.execute(
      sql`select count(*)::int as n from lifestyle_attributions where user_id = 'u-life-conc-attr'`,
    )
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1)
  })

  it('P2-5：attribution_key 段内转义 % 与 |，避免分隔符破坏幂等键', async () => {
    const userId = 'u|a%b'
    const key = lifestyleAttributionKey(userId, 'position', '2026-12-01', '2026-12-14')
    expect(key).toBe('u%7Ca%25b|position|2026-12-01|2026-12-14')

    const saved = await saveLifestyleAttribution(db, {
      userId,
      factor: 'position',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-14',
      conclusion: 'insufficient_sample',
      sampleNights: 3,
    })
    expect(saved.attribution.attributionKey).toBe(key)
    const rows = await listLifestyleAttributions(db, userId)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.attributionKey).toBe(key)
  })

  it('按用户列出归因，按周期升序', async () => {
    await saveLifestyleAttribution(db, {
      userId,
      factor: 'position',
      periodStart: '2026-12-15',
      periodEnd: '2026-12-28',
    })
    const rows = await listLifestyleAttributions(db, userId)
    expect(rows.filter((r) => r.factor === 'position').map((r) => r.periodStart)).toEqual([
      '2026-12-01',
      '2026-12-15',
    ])
  })
})

describe('DATA-03 体重序列（FR-LIFE-09）', () => {
  const userId = 'u-life-weight'

  it('同日同来源幂等、数值更正保留 created_at；同日不同来源分行', async () => {
    const first = await recordWeight(db, {
      userId,
      measuredDate: '2026-12-21',
      weightKg: 80.5,
      source: 'manual',
    })
    expect(first.action).toBe('inserted')
    expect(first.record.weightKg).toBe(80.5)

    const same = await recordWeight(db, {
      userId,
      measuredDate: '2026-12-21',
      weightKg: 80.5,
      source: 'manual',
    })
    expect(same.action).toBe('unchanged')
    expect(same.record.id).toBe(first.record.id)

    const corrected = await recordWeight(db, {
      userId,
      measuredDate: '2026-12-21',
      weightKg: 81.2,
      source: 'manual',
    })
    expect(corrected.action).toBe('updated')
    expect(corrected.record.id).toBe(first.record.id)
    expect(corrected.record.weightKg).toBe(81.2)
    expect(corrected.record.createdAt.getTime()).toBe(first.record.createdAt.getTime())

    const wearable = await recordWeight(db, {
      userId,
      measuredDate: '2026-12-21',
      weightKg: 81.0,
      source: 'wearable',
    })
    expect(wearable.action).toBe('inserted')
    expect(wearable.record.id).not.toBe(first.record.id)

    const series = await listWeightSeries(db, { userId })
    expect(series.filter((r) => r.measuredDate === '2026-12-21')).toHaveLength(2)
  })

  it('缺失写 null、0 拒绝、日期严格校验；唯一索引拦截重复行', async () => {
    const missing = await recordWeight(db, {
      userId,
      measuredDate: '2026-12-22',
      weightKg: null,
      source: 'manual',
    })
    expect(missing.record.weightKg).toBeNull()

    await expect(
      recordWeight(db, {
        userId,
        measuredDate: '2026-12-23',
        weightKg: 0,
        source: 'manual',
      }),
    ).rejects.toThrow(/正数或 null/)

    await expect(
      recordWeight(db, {
        userId,
        measuredDate: '2026-02-31',
        weightKg: 80,
        source: 'manual',
      }),
    ).rejects.toThrow(/measuredDate/)

    await expectDbFailure(
      () =>
        db.execute(
          sql`insert into lifestyle_weight_records (user_id, measured_date, weight_kg, source)
              values (${userId}, '2026-12-21', 79.9, 'manual')`,
        ),
      /lifestyle_weight_user_date_source|duplicate key|unique constraint/i,
    )
  })

  it('10 并发同键写入全部成功且只落 1 行', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        recordWeight(db, {
          userId: 'u-life-weight-conc',
          measuredDate: '2026-12-21',
          weightKg: 82.3,
          source: 'manual',
        }),
      ),
    )
    expect(results).toHaveLength(10)
    expect(results.filter((r) => r.action === 'inserted')).toHaveLength(1)
    const rows = await db.execute(
      sql`select count(*)::int as n from lifestyle_weight_records where user_id = 'u-life-weight-conc'`,
    )
    expect(Number((rows.rows[0] as { n: number }).n)).toBe(1)
  })

  it('连续 4 周上升序列可回放（FR-LIFE-09 触发条件）', async () => {
    const seriesUser = 'u-life-weight-series'
    const points = [
      { measuredDate: '2026-11-23', weightKg: 80.2 },
      { measuredDate: '2026-11-30', weightKg: 80.9 },
      { measuredDate: '2026-12-07', weightKg: 81.6 },
      { measuredDate: '2026-12-14', weightKg: 82.4 },
    ]
    for (const point of points) {
      await recordWeight(db, { userId: seriesUser, ...point, source: 'manual' })
    }
    const series = await listWeightSeries(db, { userId: seriesUser })
    expect(series.map((r) => r.measuredDate)).toEqual(points.map((p) => p.measuredDate))
    expect(series.map((r) => r.weightKg)).toEqual(points.map((p) => p.weightKg))

    const rising = series.every(
      (row, index) => index === 0 || (row.weightKg ?? 0) > (series[index - 1]!.weightKg ?? 0),
    )
    expect(rising).toBe(true)

    const windowed = await listWeightSeries(db, {
      userId: seriesUser,
      from: '2026-11-30',
      to: '2026-12-07',
    })
    expect(windowed.map((r) => r.measuredDate)).toEqual(['2026-11-30', '2026-12-07'])
  })
})

describe('DATA-03 FR-LIFE-01~13 字段映射', () => {
  /**
   * 映射口径（与 docs/m2/data-03-lifestyle-model.md §2 一致）：
   * - FR-LIFE-01：lifestyle_factors.signal/actionable/rank/selection_reason/doctor_priority/source
   *   + lifestyle_plans.primary_factor/observation_factors/selection_reason/parked_note
   * - FR-LIFE-02：lifestyle_plans.week_start/status/ability_level + lifestyle_tasks 的时间锚点/完成标准/替代版
   * - FR-LIFE-03：lifestyle_tasks.ability_level/estimated_minutes/requires_items/item_type/library_task_key
   * - FR-LIFE-04：lifestyle_checkins.status/feedback/evidence_status
   * - FR-LIFE-05：lifestyle_tasks.time_anchor + lifestyle_plans.status（暂停/夜间不触达由 BE-07 执行）
   * - FR-LIFE-06：lifestyle_plans.status/status_reason（暂停一周、低压力询问由 BE-07 执行）
   * - FR-LIFE-07：factor=alcohol_sedative 的 signal/evidence_nights
   * - FR-LIFE-08：factor=position 的 tasks 与 checkins
   * - FR-LIFE-09：factor=weight
   * - FR-LIFE-10：factor=congestion_allergy
   * - FR-LIFE-11：factor=sleep_regularity / exercise_timing
   * - FR-LIFE-12：lifestyle_plans.revision/adjustment_reason/previous_snapshot + lifestyle_tasks.locked
   * - FR-LIFE-13：lifestyle_attributions 的三段对照、sample_nights、comparable、confounders、conclusion
   * - FR-LIFE-14：lifestyle_attributions.next_action/review
   */
  it('13 条 FR 的代表字段可写入并读回', async () => {
    const userId = 'u-life-map'
    const factors = await saveLifestyleFactors(db, userId, [
      {
        factor: 'weight',
        role: 'primary',
        signal: 'present',
        evidenceNights: 4,
        actionable: true,
        rank: 1,
        selectionReason: 'BMI 与事件指数同期上升',
        source: 'mixed',
        doctorPriority: true,
      },
      { factor: 'position', role: 'observation', signal: 'present', evidenceNights: 3, actionable: true },
      { factor: 'alcohol_sedative', role: 'observation', signal: 'single_night', evidenceNights: 1 },
      { factor: 'congestion_allergy', role: 'not_selected', signal: 'absent' },
      { factor: 'sleep_regularity', role: 'not_selected', signal: 'insufficient' },
      { factor: 'exercise_timing', role: 'not_selected', signal: 'unsupported' },
    ])
    expect(factors.inserted).toBe(6)

    const plan = await saveLifestylePlan(db, userId, {
      weekStart: '2026-12-21',
      primaryFactor: 'weight',
      observationFactors: ['position', 'alcohol_sedative'],
      selectionReason: '先做体重这一件',
      parkedNote: '其他因素这周先不动',
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '固定晚餐时间',
          abilityLevel: 1,
          estimatedMinutes: 2,
          timeAnchor: 'after_dinner',
          completionStandard: '晚餐时间与昨天相差不超过 30 分钟',
          fallbackAction: '只记录晚餐时间',
          requiresItems: false,
          itemType: null,
          libraryTaskKey: 'weight-l1',
        },
        {
          taskKey: 'position-l1',
          factor: 'position',
          actionText: '睡前靠背垫',
          abilityLevel: 2,
          estimatedMinutes: 2,
          timeAnchor: 'before_bed',
          completionStandard: '靠背垫放到背后',
          fallbackAction: '前 30 分钟侧卧',
          requiresItems: true,
          itemType: '靠背垫',
          libraryTaskKey: 'position-l1',
        },
      ],
    })
    expect(plan.plan.primaryFactor).toBe('weight')
    expect(plan.plan.parkedNote).toBe('其他因素这周先不动')
    expect(plan.tasks.map((t) => t.timeAnchor)).toEqual(['before_bed', 'after_dinner'])
    expect(plan.tasks.every((t) => t.abilityLevel !== null)).toBe(true)

    // FR-LIFE-02/03 字段读回：估算耗时、完成标准、替代版、物品类型、库条目键
    const weightTask = plan.tasks.find((t) => t.taskKey === 'weight-l1')!
    expect(weightTask.estimatedMinutes).toBe(2)
    expect(weightTask.completionStandard).toBe('晚餐时间与昨天相差不超过 30 分钟')
    expect(weightTask.fallbackAction).toBe('只记录晚餐时间')
    expect(weightTask.requiresItems).toBe(false)
    expect(weightTask.itemType).toBeNull()
    expect(weightTask.libraryTaskKey).toBe('weight-l1')

    const positionTask = plan.tasks.find((t) => t.taskKey === 'position-l1')!
    expect(positionTask.estimatedMinutes).toBe(2)
    expect(positionTask.completionStandard).toBe('靠背垫放到背后')
    expect(positionTask.fallbackAction).toBe('前 30 分钟侧卧')
    expect(positionTask.requiresItems).toBe(true)
    expect(positionTask.itemType).toBe('靠背垫')
    expect(positionTask.libraryTaskKey).toBe('position-l1')

    const checkin = await recordLifestyleCheckin(db, {
      userId,
      taskId: plan.tasks[0]!.id,
      checkinDate: '2026-12-21',
      status: 'done',
      evidenceStatus: 'consistent',
      feedback: '晚餐时间比上周稳定',
    })
    expect(checkin.checkin.status).toBe('done')

    await recordWeight(db, {
      userId,
      measuredDate: '2026-12-21',
      weightKg: 82.4,
      source: 'manual',
    })
    const weightSeries = await listWeightSeries(db, { userId })
    expect(weightSeries).toHaveLength(1)
    expect(weightSeries[0]!.weightKg).toBe(82.4)

    const attribution = await saveLifestyleAttribution(db, {
      userId,
      planId: plan.plan.id,
      factor: 'weight',
      periodStart: '2026-12-21',
      periodEnd: '2027-01-03',
      execution: { checkinDays: 10, doneCount: 7 },
      intermediateMetrics: { dinnerTimeStdMinutes: 22 },
      resultMetrics: { ahi: 7.2, weightKg: 82.4 },
      sampleNights: 9,
      executionWeeks: 2,
      comparable: true,
      confounders: [],
      conclusion: 'observed',
      conclusionNote: '观察到晚餐时间更稳定，AHI 同期下降；样本 9 晚，不构成因果结论',
      nextAction: 'continue',
      review: { completionRate: 0.7, effectiveTasks: ['weight-l1'] },
    })
    expect(attribution.attribution.conclusion).toBe('observed')
    expect(attribution.attribution.nextAction).toBe('continue')
    expect(attribution.attribution.notCausal).toBe(true)
    expect(attribution.attribution.confounders).toEqual([])

    const bundle = await loadLifestylePlanBundle(db, { userId, weekStart: '2026-12-21' })
    expect(bundle!.currentTasks).toHaveLength(2)
    expect(bundle!.checkins).toHaveLength(1)
  })
})
