/**
 * BE-07 · 周计划生成、调整、≤3 微任务与 locked 跨版本契约（FR-LIFE-02/03/12/14）。
 *
 * 走真实 PGlite + DATA-03 迁移，锁定：
 * - 周一归一、计划 ≤3 强校验（含锁定任务）、同内容幂等；
 * - locked 任务跨 revision 自动显式带入；带入后超过 3 个则拒绝改版，revision 不变；
 * - ended 计划内容/任务/状态冻结；
 * - 完成率 <30% 降级、连续两周 ≥80% 升级；无任务时完成率 null，不写 0。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { lifestylePlans } from '@/lib/db/schema'
import {
  adjustLifestylePlan,
  generateLifestylePlan,
  loadPlanView,
  restorePlanService,
  setPlanStatusService,
  setTaskStatusService,
} from '@/lib/lifestyle/plan-service'
import { selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import { checkinLifestyleTask } from '@/lib/lifestyle/checkin-service'
import type { LifestyleTaskInput } from '@/lib/lifestyle/plans'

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

async function seedFactors(userId: string): Promise<void> {
  await selectLifestyleFactors(db, {
    userId,
    factors: [
      { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      { factor: 'weight', signal: 'present', evidenceNights: 7, actionable: true, rank: 2 },
      { factor: 'alcohol_sedative', signal: 'present', evidenceNights: 5, actionable: true, rank: 3 },
    ],
  })
}

function task(over: Partial<LifestyleTaskInput> & Pick<LifestyleTaskInput, 'taskKey'>): LifestyleTaskInput {
  return {
    factor: 'position',
    actionText: '睡前把靠背垫放到背后',
    abilityLevel: 1,
    timeAnchor: 'before_bed',
    completionStandard: '躺下时背后有支撑',
    fallbackAction: '用枕头垫高一侧',
    requiresItems: true,
    itemType: '靠背垫',
    libraryTaskKey: over.taskKey,
    ...over,
  }
}

describe('BE-07 周计划生成（FR-LIFE-02）', () => {
  it('非周一输入归一到周一；主攻 + 2 观察项生成 3 个微任务；默认能力级 1', async () => {
    const userId = 'u-be07-p-generate'
    await seedFactors(userId)
    const at = new Date(2026, 11, 23, 10, 0, 0) // 周三
    const result = await generateLifestylePlan(db, { userId, at })
    expect(result.weekStart).toBe('2026-12-21')
    expect(result.weekStartNormalized).toBe(true)
    expect(result.action).toBe('inserted')
    expect(result.plan.primaryFactor).toBe('position')
    expect(result.plan.observationFactors).toEqual(['weight', 'alcohol_sedative'])
    expect(result.plan.taskCount).toBe(3)
    expect(result.tasks).toHaveLength(3)
    expect(result.abilityLevel).toBe(1)
    expect(result.tasks.map((row) => row.factor).sort()).toEqual([
      'alcohol_sedative',
      'position',
      'weight',
    ])
    for (const row of result.tasks) {
      expect(row.libraryTaskKey).toBeTruthy()
      expect(row.estimatedMinutes).toBeGreaterThan(0)
    }
  })

  it('同内容重复生成幂等：不升 revision、任务 id 不变', async () => {
    const userId = 'u-be07-p-idempotent'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const first = await generateLifestylePlan(db, { userId, at })
    const second = await generateLifestylePlan(db, { userId, at })
    expect(second.action).toBe('unchanged')
    expect(second.plan.revision).toBe(1)
    expect(second.tasks.map((row) => row.id)).toEqual(first.tasks.map((row) => row.id))
  })

  it('计划 ≤3 强校验：显式传 4 个微任务直接拒绝', async () => {
    const userId = 'u-be07-p-limit'
    await seedFactors(userId)
    await expect(
      generateLifestylePlan(db, {
        userId,
        at: new Date(2026, 11, 21, 10, 0, 0),
        tasks: [
          task({ taskKey: 'position-l1' }),
          task({ taskKey: 'position-l2', abilityLevel: 2 }),
          task({ taskKey: 'position-l3', abilityLevel: 3 }),
          task({ taskKey: 'weight-l1', factor: 'weight' }),
        ],
      }),
    ).rejects.toThrow(/不能超过 3 个/)
  })

  it('仅观察计划：无主攻、无任务、taskCount=0，完成率为 null（不写 0）', async () => {
    const userId = 'u-be07-p-observe'
    const result = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
      primaryFactor: null,
      observationFactors: [],
    })
    expect(result.plan.primaryFactor).toBeNull()
    expect(result.plan.taskCount).toBe(0)
    const view = await loadPlanView(db, {
      userId,
      weekStart: '2026-12-21',
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    expect(view!.completion.completionRate).toBeNull()
    expect(view!.completion.expectedTaskDays).toBeNull()
    expect(view!.completion.taskCount).toBe(0)
  })

  it('六类因素都能生成对应主攻微任务（FR-LIFE-07~11）', async () => {
    const factors = [
      'weight',
      'alcohol_sedative',
      'position',
      'congestion_allergy',
      'sleep_regularity',
      'exercise_timing',
    ] as const
    for (const factor of factors) {
      const userId = `u-be07-p-factor-${factor}`
      const result = await generateLifestylePlan(db, {
        userId,
        at: new Date(2026, 11, 21, 10, 0, 0),
        primaryFactor: factor,
        observationFactors: [],
        abilityLevel: 1,
      })
      expect(result.tasks).toHaveLength(1)
      expect(result.tasks[0]!.factor).toBe(factor)
      expect(result.tasks[0]!.libraryTaskKey).toBe(`${factor}-l1`)
    }
  })

  it('跨周生成时上一周 3 个 locked 任务全部带入：不新增任务、不超限', async () => {
    const userId = 'u-be07-p-locked-nextweek'
    await seedFactors(userId)
    const week1 = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
    })
    for (const row of week1.tasks) {
      await setTaskStatusService(db, { userId, taskId: row.id, status: 'active', locked: true })
    }
    const week2 = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 28, 10, 0, 0),
      weekStart: '2026-12-28',
    })
    expect(week2.plan.taskCount).toBe(3)
    expect(week2.tasks.every((row) => row.locked)).toBe(true)
    expect(week2.carriedLockedTaskKeys).toHaveLength(3)
  })

  it('未开始的未来周：完成率为 null，不提前写 0', async () => {
    const userId = 'u-be07-p-future'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-28',
    })
    const view = await loadPlanView(db, {
      userId,
      weekStart: generated.weekStart,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    expect(view!.completion.elapsedDays).toBeNull()
    expect(view!.completion.expectedTaskDays).toBeNull()
    expect(view!.completion.completionRate).toBeNull()
  })

  it('用户已拒绝的因素：显式指定为主攻被 400 拒绝', async () => {
    const userId = 'u-be07-p-excluded'
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
        {
          factor: 'alcohol_sedative',
          excluded: true,
          excludedUntil: '2027-03-31',
          excludedReason: '用户明确不愿记录饮酒',
        },
      ],
    })
    await expect(
      generateLifestylePlan(db, {
        userId,
        at: new Date(2026, 11, 21, 10, 0, 0),
        weekStart: '2026-12-21',
        primaryFactor: 'alcohol_sedative',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('10 并发同周生成：只落 1 个计划、任务不重复', async () => {
    const userId = 'u-be07-p-concurrent'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const results = await Promise.all(
      Array.from({ length: 10 }, () => generateLifestylePlan(db, { userId, at })),
    )
    expect(results).toHaveLength(10)
    const plans = await db.select().from(lifestylePlans).where(eq(lifestylePlans.userId, userId))
    expect(plans).toHaveLength(1)
    const view = await loadPlanView(db, { userId, weekStart: '2026-12-21', at })
    expect(view!.currentTasks).toHaveLength(3)
  })
})

describe('BE-07 计划调整与 locked 契约（FR-LIFE-12）', () => {
  it('内容变更必须说明原因；提供原因后升 revision、旧任务 retired、历史打卡保留', async () => {
    const userId = 'u-be07-p-adjust'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const generated = await generateLifestylePlan(db, { userId, at })
    const primaryTask = generated.tasks.find((row) => row.factor === 'position')!
    await checkinLifestyleTask(db, {
      userId,
      taskId: primaryTask.id,
      at,
      checkinDate: '2026-12-21',
      status: 'done',
    })

    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: '2026-12-21',
        abilityLevel: 2,
      }),
    ).rejects.toThrow(/adjustmentReason/)

    const adjusted = await adjustLifestylePlan(db, {
      userId,
      weekStart: '2026-12-21',
      abilityLevel: 2,
      adjustmentReason: '用户反馈有点难，先降一级再试',
    })
    expect(adjusted.action).toBe('updated')
    expect(adjusted.plan.revision).toBe(2)
    expect(adjusted.plan.previousSnapshot?.revision).toBe(1)
    expect(adjusted.currentTasks.some((row) => row.taskKey === 'position-l2')).toBe(true)

    const view = await loadPlanView(db, { userId, weekStart: '2026-12-21', at })
    const oldTask = view!.tasks.find((row) => row.id === primaryTask.id)!
    expect(oldTask.status).toBe('retired')
    expect(view!.checkins).toHaveLength(1)
  })

  it('locked 任务跨改版自动显式带入；新版本仍 locked=true', async () => {
    const userId = 'u-be07-p-locked'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const generated = await generateLifestylePlan(db, { userId, at })
    const lockedTask = generated.tasks.find((row) => row.factor === 'position')!
    await setTaskStatusService(db, {
      userId,
      taskId: lockedTask.id,
      status: 'active',
      locked: true,
    })

    const adjusted = await adjustLifestylePlan(db, {
      userId,
      weekStart: '2026-12-21',
      primaryFactor: 'weight',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [task({ taskKey: 'weight-l1', factor: 'weight', actionText: '记下今天的晚餐时间' })],
      adjustmentReason: '改为主攻体重，保留用户锁定的体位任务',
    })
    expect(adjusted.plan.revision).toBe(2)
    expect(adjusted.carriedLockedTaskKeys).toContain(lockedTask.taskKey)
    const carried = adjusted.currentTasks.find((row) => row.taskKey === lockedTask.taskKey)
    expect(carried?.locked).toBe(true)
    expect(carried?.factor).toBe('position')
  })

  it('locked 任务 + 新任务超过 3 个：拒绝改版，revision 不变', async () => {
    const userId = 'u-be07-p-locked-overflow'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const generated = await generateLifestylePlan(db, { userId, at })
    for (const row of generated.tasks) {
      await setTaskStatusService(db, { userId, taskId: row.id, status: 'active', locked: true })
    }
    const before = await loadPlanView(db, { userId, weekStart: '2026-12-21', at })
    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: '2026-12-21',
        tasks: [
          task({ taskKey: 'weight-l1', factor: 'weight' }),
          task({ taskKey: 'weight-l2', factor: 'weight' }),
          task({ taskKey: 'weight-l3', factor: 'weight' }),
        ],
        adjustmentReason: '尝试塞入 3 个新任务',
      }),
    ).rejects.toThrow(/不能超过 3 个/)
    const after = await loadPlanView(db, { userId, weekStart: '2026-12-21', at })
    expect(after!.plan.revision).toBe(before!.plan.revision)
    expect(after!.currentTasks).toHaveLength(3)
  })

  it('ended 计划冻结：改内容、改状态、改任务都拒绝', async () => {
    const userId = 'u-be07-p-ended'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const generated = await generateLifestylePlan(db, { userId, at })
    await setPlanStatusService(db, {
      userId,
      weekStart: '2026-12-21',
      status: 'ended',
      reason: '本周提前结束',
    })
    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: '2026-12-21',
        abilityLevel: 2,
        adjustmentReason: '结束后再改',
      }),
    ).rejects.toThrow(/已结束/)
    await expect(
      setPlanStatusService(db, { userId, weekStart: '2026-12-21', status: 'active' }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
    await expect(
      setTaskStatusService(db, {
        userId,
        taskId: generated.tasks[0]!.id,
        status: 'paused',
      }),
    ).rejects.toThrow(/已结束/)
    await expect(
      checkinLifestyleTask(db, {
        userId,
        taskId: generated.tasks[0]!.id,
        at,
        status: 'done',
      }),
    ).rejects.toThrow(/已结束/)
  })

  it('微任务状态机：active ↔ paused，retired 终态', async () => {
    const userId = 'u-be07-p-task-state'
    await seedFactors(userId)
    const at = new Date(2026, 11, 21, 10, 0, 0)
    const generated = await generateLifestylePlan(db, { userId, at })
    const target = generated.tasks[0]!
    const paused = await setTaskStatusService(db, {
      userId,
      taskId: target.id,
      status: 'paused',
    })
    expect(paused.task.status).toBe('paused')
    const resumed = await setTaskStatusService(db, {
      userId,
      taskId: target.id,
      status: 'active',
    })
    expect(resumed.task.status).toBe('active')
    await setTaskStatusService(db, { userId, taskId: target.id, status: 'retired' })
    await expect(
      setTaskStatusService(db, { userId, taskId: target.id, status: 'active' }),
    ).rejects.toThrow(/非法状态迁移/)
  })
})

describe('BE-07 状态迁移错误码（P1-1）', () => {
  it('active → paused → active：合法迁移仍 200，不被错误码收紧误伤', async () => {
    const userId = 'u-be07-p-legal-status'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    const paused = await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'paused',
      reason: '出差',
    })
    expect(paused.plan.status).toBe('paused')
    const resumed = await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'active',
    })
    expect(resumed.plan.status).toBe('active')
    expect(resumed.action).toBe('updated')
  })

  it('completed → active：非法迁移返回 400，不落到 500', async () => {
    const userId = 'u-be07-p-completed-active'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'completed',
      reason: '本周完成',
    })
    await expect(
      setPlanStatusService(db, {
        userId,
        weekStart: generated.weekStart,
        status: 'active',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('ended → active：非法迁移返回 400，不落到 500', async () => {
    const userId = 'u-be07-p-ended-active'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'ended',
      reason: '用户结束',
    })
    await expect(
      setPlanStatusService(db, {
        userId,
        weekStart: generated.weekStart,
        status: 'active',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('adjust 走状态分支时同样返回 400，而不是 500', async () => {
    const userId = 'u-be07-p-adjust-status-error'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'completed',
      reason: '本周完成',
    })
    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: generated.weekStart,
        status: 'active',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('adjust 对 ended 计划只改状态：ended→active 返回 400', async () => {
    const userId = 'u-be07-p-adjust-ended-status'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    await setPlanStatusService(db, {
      userId,
      weekStart: generated.weekStart,
      status: 'ended',
      reason: '用户结束',
    })
    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: generated.weekStart,
        status: 'active',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('用户已拒绝的因素：adjust 显式指定为主攻被 400 拒绝', async () => {
    const userId = 'u-be07-p-adjust-excluded'
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
        {
          factor: 'alcohol_sedative',
          excluded: true,
          excludedUntil: '2027-03-31',
          excludedReason: '用户明确不愿记录饮酒',
        },
      ],
    })
    const generated = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 21, 10, 0, 0),
    })
    await expect(
      adjustLifestylePlan(db, {
        userId,
        weekStart: generated.weekStart,
        primaryFactor: 'alcohol_sedative',
        adjustmentReason: '改为饮酒主攻',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })
})

describe('BE-07 观察项拒绝校验（P1）', () => {
  async function seedWithExcludedObservation(userId: string, excludedUntil: string | null) {
    await selectLifestyleFactors(db, {
      userId,
      factors: [
        { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
        { factor: 'weight', signal: 'present', evidenceNights: 7, actionable: true, rank: 2 },
        {
          factor: 'alcohol_sedative',
          excluded: true,
          excludedUntil,
          excludedReason: '用户明确不愿记录饮酒',
        },
      ],
    })
  }

  it('generate：观察项未过期 400；过期放行；正常观察项不受影响', async () => {
    const futureUser = 'u-be07-p-observe-future'
    await seedWithExcludedObservation(futureUser, '2099-12-31')
    await expect(
      generateLifestylePlan(db, {
        userId: futureUser,
        at: new Date(2026, 11, 21, 10, 0, 0),
        weekStart: '2026-12-21',
        primaryFactor: 'position',
        observationFactors: ['alcohol_sedative'],
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })

    const expiredUser = 'u-be07-p-observe-expired'
    await seedWithExcludedObservation(expiredUser, '2020-01-01')
    const expired = await generateLifestylePlan(db, {
      userId: expiredUser,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: ['alcohol_sedative'],
    })
    expect(expired.plan.observationFactors).toEqual(['alcohol_sedative'])
    expect(expired.tasks.map((row) => row.factor).sort()).toEqual(['alcohol_sedative', 'position'])

    const normalUser = 'u-be07-p-observe-normal'
    await seedWithExcludedObservation(normalUser, '2099-12-31')
    const normal = await generateLifestylePlan(db, {
      userId: normalUser,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: ['weight'],
    })
    expect(normal.plan.observationFactors).toEqual(['weight'])
    expect(normal.tasks.map((row) => row.factor).sort()).toEqual(['position', 'weight'])
  })

  it('adjust：观察项未过期 400；过期放行；正常观察项保持不变', async () => {
    const futureUser = 'u-be07-p-adjust-observe-future'
    await seedWithExcludedObservation(futureUser, '2099-12-31')
    const futurePlan = await generateLifestylePlan(db, {
      userId: futureUser,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: ['weight'],
    })
    await expect(
      adjustLifestylePlan(db, {
        userId: futureUser,
        weekStart: futurePlan.weekStart,
        observationFactors: ['alcohol_sedative'],
        adjustmentReason: '尝试把饮酒加入观察',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })

    const expiredUser = 'u-be07-p-adjust-observe-expired'
    await seedWithExcludedObservation(expiredUser, '2020-01-01')
    const expiredPlan = await generateLifestylePlan(db, {
      userId: expiredUser,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: ['weight'],
    })
    const expiredAdjusted = await adjustLifestylePlan(db, {
      userId: expiredUser,
      weekStart: expiredPlan.weekStart,
      observationFactors: ['alcohol_sedative'],
      adjustmentReason: '拒绝期已过，重新纳入观察',
    })
    expect(expiredAdjusted.plan.observationFactors).toEqual(['alcohol_sedative'])

    const normalUser = 'u-be07-p-adjust-observe-normal'
    await seedWithExcludedObservation(normalUser, '2099-12-31')
    const normalPlan = await generateLifestylePlan(db, {
      userId: normalUser,
      at: new Date(2026, 11, 21, 10, 0, 0),
      weekStart: '2026-12-21',
      primaryFactor: 'position',
      observationFactors: ['weight'],
    })
    const normalAdjusted = await adjustLifestylePlan(db, {
      userId: normalUser,
      weekStart: normalPlan.weekStart,
      observationFactors: ['weight'],
    })
    expect(normalAdjusted.plan.observationFactors).toEqual(['weight'])
    expect(normalAdjusted.action).toBe('unchanged')
  })
})

describe('BE-07 完成率驱动调整（FR-LIFE-12）', () => {
  async function planWithOneTask(userId: string, weekStart: string, at: Date) {
    return generateLifestylePlan(db, {
      userId,
      at,
      weekStart,
      primaryFactor: 'position',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [task({ taskKey: 'position-l1' })],
    })
  }

  it('上周完成率 <30%：本周只生成 1 个微任务并降级（最低 1 级）', async () => {
    const userId = 'u-be07-p-downgrade'
    await seedFactors(userId)
    const week1At = new Date(2026, 11, 21, 10, 0, 0)
    await planWithOneTask(userId, '2026-12-21', week1At)
    const week2 = await generateLifestylePlan(db, {
      userId,
      at: new Date(2026, 11, 28, 10, 0, 0),
      weekStart: '2026-12-28',
    })
    expect(week2.previousCompletionRate).toBe(0)
    expect(week2.adjustment).toBe('downgrade')
    expect(week2.abilityLevel).toBe(1)
    expect(week2.plan.taskCount).toBe(1)
  })

  it('连续两周完成率 ≥80%：本周升级一级', async () => {
    const userId = 'u-be07-p-upgrade'
    await seedFactors(userId)
    for (const [weekStart, day] of [['2026-12-21', 21], ['2026-12-28', 28]] as const) {
      const at = new Date(2026, 11, day, 10, 0, 0)
      const generated = await planWithOneTask(userId, weekStart, at)
      const taskId = generated.tasks[0]!.id
      for (let offset = 0; offset < 7; offset += 1) {
        const checkinAt = new Date(2026, 11, day + offset, 22, 0, 0)
        const dateKey = `${checkinAt.getFullYear()}-${String(checkinAt.getMonth() + 1).padStart(2, '0')}-${String(checkinAt.getDate()).padStart(2, '0')}`
        await checkinLifestyleTask(db, {
          userId,
          taskId,
          at: checkinAt,
          checkinDate: dateKey,
          status: 'done',
        })
      }
    }
    const week3 = await generateLifestylePlan(db, {
      userId,
      at: new Date(2027, 0, 4, 10, 0, 0),
      weekStart: '2027-01-04',
    })
    expect(week3.previousCompletionRate).toBe(1)
    expect(week3.adjustment).toBe('upgrade')
    expect(week3.abilityLevel).toBe(2)
  })
})

describe('BE-07 版本恢复（FR-LIFE-12/14）', () => {
  const weekStart = '2026-12-21'
  const at = new Date(2026, 11, 21, 10, 0, 0)

  it('恢复上一版：产生新 revision，任务与能力级回到上一版', async () => {
    const userId = 'u-be07-p-restore-prev'
    await seedFactors(userId)
    const generated = await generateLifestylePlan(db, { userId, at })
    expect(generated.plan.revision).toBe(1)

    await adjustLifestylePlan(db, {
      userId,
      weekStart,
      abilityLevel: 2,
      adjustmentReason: '用户想先升一级试试',
    })

    const restored = await restorePlanService(db, { userId, weekStart })
    expect(restored.targetRevision).toBe(1)
    expect(restored.action).toBe('updated')
    expect(restored.plan.revision).toBe(3)
    expect(restored.plan.abilityLevel).toBe(1)
    expect(restored.currentTasks.map((row) => row.taskKey).sort()).toEqual(
      generated.tasks.map((row) => row.taskKey).sort(),
    )
  })

  it('指定 targetRevision 恢复更早版本；不存在的 revision 400', async () => {
    const userId = 'u-be07-p-restore-target'
    await seedFactors(userId)
    await generateLifestylePlan(db, { userId, at })
    await adjustLifestylePlan(db, {
      userId,
      weekStart,
      abilityLevel: 2,
      adjustmentReason: '第一次调整：升到 2 级',
    })
    const second = await adjustLifestylePlan(db, {
      userId,
      weekStart,
      abilityLevel: 3,
      adjustmentReason: '第二次调整：升到 3 级',
    })
    expect(second.plan.revision).toBe(3)

    const restored = await restorePlanService(db, { userId, weekStart, targetRevision: 1 })
    expect(restored.targetRevision).toBe(1)
    expect(restored.plan.revision).toBe(4)
    expect(restored.plan.abilityLevel).toBe(1)

    await expect(
      restorePlanService(db, { userId, weekStart, targetRevision: 99 }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
    // 当前 revision 不是历史版本，不能当作 targetRevision
    await expect(
      restorePlanService(db, { userId, weekStart, targetRevision: restored.plan.revision }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
  })

  it('恢复带入当前 locked 任务；带入后超过 3 个拒绝且 revision 不变', async () => {
    const userId = 'u-be07-p-restore-locked'
    await seedFactors(userId)
    await generateLifestylePlan(db, {
      userId,
      at,
      tasks: [
        task({ taskKey: 'position-l1' }),
        task({ taskKey: 'weight-l1', factor: 'weight' }),
        task({ taskKey: 'alcohol_sedative-l1', factor: 'alcohol_sedative' }),
      ],
    })
    await adjustLifestylePlan(db, {
      userId,
      weekStart,
      tasks: [
        task({ taskKey: 'position-l2', abilityLevel: 2 }),
        task({ taskKey: 'weight-l2', factor: 'weight', abilityLevel: 2 }),
        task({ taskKey: 'alcohol_sedative-l2', factor: 'alcohol_sedative', abilityLevel: 2 }),
      ],
      adjustmentReason: '整体换成 2 级动作',
    })
    const before = await loadPlanView(db, { userId, weekStart, at })
    const rev2Task = before!.currentTasks.find((row) => row.taskKey === 'weight-l2')!
    await setTaskStatusService(db, {
      userId,
      taskId: rev2Task.id,
      status: 'active',
      locked: true,
    })

    await expect(restorePlanService(db, { userId, weekStart, targetRevision: 1 })).rejects.toMatchObject(
      { code: 'task_limit_exceeded', status: 400 },
    )
    const after = await loadPlanView(db, { userId, weekStart, at })
    expect(after!.plan.revision).toBe(before!.plan.revision)
    expect(after!.currentTasks).toHaveLength(3)
  })

  it('locked 任务显式带入恢复后的新 revision（≤3 时成功）', async () => {
    const userId = 'u-be07-p-restore-carry'
    await seedFactors(userId)
    await generateLifestylePlan(db, {
      userId,
      at,
      tasks: [task({ taskKey: 'position-l1' })],
    })
    await adjustLifestylePlan(db, {
      userId,
      weekStart,
      tasks: [task({ taskKey: 'weight-l1', factor: 'weight' })],
      adjustmentReason: '改为体重主攻',
    })
    const before = await loadPlanView(db, { userId, weekStart, at })
    const locked = before!.currentTasks[0]!
    await setTaskStatusService(db, {
      userId,
      taskId: locked.id,
      status: 'active',
      locked: true,
    })

    const restored = await restorePlanService(db, { userId, weekStart, targetRevision: 1 })
    expect(restored.plan.revision).toBe(3)
    expect(restored.carriedLockedTaskKeys).toEqual(['weight-l1'])
    const carried = restored.currentTasks.find((row) => row.taskKey === 'weight-l1')
    expect(carried?.locked).toBe(true)
    expect(restored.currentTasks.some((row) => row.taskKey === 'position-l1')).toBe(true)
    expect(restored.currentTasks).toHaveLength(2)
  })

  it('ended 计划恢复 409；无历史版本 400', async () => {
    const userId = 'u-be07-p-restore-ended'
    await seedFactors(userId)
    await generateLifestylePlan(db, { userId, at })
    await expect(restorePlanService(db, { userId, weekStart })).rejects.toMatchObject({
      code: 'invalid_input',
      status: 400,
    })

    await adjustLifestylePlan(db, {
      userId,
      weekStart,
      abilityLevel: 2,
      adjustmentReason: '升一级',
    })
    await setPlanStatusService(db, { userId, weekStart, status: 'ended', reason: '提前结束' })
    await expect(restorePlanService(db, { userId, weekStart })).rejects.toMatchObject({
      code: 'plan_ended_frozen',
      status: 409,
    })
  })
})
