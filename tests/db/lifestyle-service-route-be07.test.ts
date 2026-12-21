/**
 * BE-07 · 生活方式服务路由契约（M2-3；AC-19）。
 *
 * 走真实 Next 路由 + 真实 PGlite（`getSeededRuntimeDb()`），锁定：
 * - 因素选择、周计划生成/调整、微任务状态、三态打卡、提示、归因读取均可走通；
 * - 计划 ≤3、locked 跨版本带入、ended 冻结在 HTTP 层的状态码契约；
 * - 每日 ≤1 提示并计入全局配额；并发同键打卡只落 1 行；
 * - 非法入参 400、计划不存在 404、ended 冻结 409。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSeededRuntimeDb } from '@/lib/db/runtime'
import {
  lifestyleAttributions,
  lifestyleCheckins,
  lifestyleEngagementAcks,
  lifestyleFactors,
  lifestylePlans,
  lifestyleTasks,
  lifestyleWeightRecords,
  profile,
  reminderDispatchRecords,
  reminderQuotaSlots,
} from '@/lib/db/schema'
import { SEED_USER_ID } from '@/lib/db/seed'
import { localDateKey } from '@/lib/lifestyle/calendar'

const dataDir = mkdtempSync(join(tmpdir(), 'pglite-be07-'))
process.env.PGLITE_DIR = dataDir
process.env.DB_AUTO_SEED = '0'

type Json = Record<string, any>

let factorsPost: (req: Request) => Promise<Response>
let factorsGet: (req: Request) => Promise<Response>
let plansPost: (req: Request) => Promise<Response>
let plansGet: (req: Request) => Promise<Response>
let tasksPatch: (req: Request) => Promise<Response>
let checkinsPost: (req: Request) => Promise<Response>
let checkinsGet: (req: Request) => Promise<Response>
let tipsPost: (req: Request) => Promise<Response>
let attributionsPost: (req: Request) => Promise<Response>
let attributionsGet: (req: Request) => Promise<Response>
let weightsPost: (req: Request) => Promise<Response>
let weightsGet: (req: Request) => Promise<Response>

beforeAll(async () => {
  const factors = await import('@/app/api/lifestyle/factors/route')
  factorsPost = factors.POST as (req: Request) => Promise<Response>
  factorsGet = factors.GET as (req: Request) => Promise<Response>
  const plans = await import('@/app/api/lifestyle/plans/route')
  plansPost = plans.POST as (req: Request) => Promise<Response>
  plansGet = plans.GET as (req: Request) => Promise<Response>
  const tasks = await import('@/app/api/lifestyle/tasks/route')
  tasksPatch = tasks.PATCH as (req: Request) => Promise<Response>
  const checkins = await import('@/app/api/lifestyle/checkins/route')
  checkinsPost = checkins.POST as (req: Request) => Promise<Response>
  checkinsGet = checkins.GET as (req: Request) => Promise<Response>
  const tips = await import('@/app/api/lifestyle/tips/route')
  tipsPost = tips.POST as (req: Request) => Promise<Response>
  const attributions = await import('@/app/api/lifestyle/attributions/route')
  attributionsPost = attributions.POST as (req: Request) => Promise<Response>
  attributionsGet = attributions.GET as (req: Request) => Promise<Response>
  const weights = await import('@/app/api/lifestyle/weights/route')
  weightsPost = weights.POST as (req: Request) => Promise<Response>
  weightsGet = weights.GET as (req: Request) => Promise<Response>
})

beforeEach(async () => {
  const { db } = await getSeededRuntimeDb()
  await db.delete(lifestyleEngagementAcks)
  await db.delete(lifestyleCheckins)
  await db.delete(lifestyleTasks)
  await db.delete(lifestyleAttributions)
  await db.delete(lifestylePlans)
  await db.delete(lifestyleFactors)
  await db.delete(lifestyleWeightRecords)
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  await db.delete(profile)
})

afterAll(async () => {
  const { db, client } = await getSeededRuntimeDb()
  await db.delete(lifestyleEngagementAcks)
  await db.delete(lifestyleCheckins)
  await db.delete(lifestyleTasks)
  await db.delete(lifestyleAttributions)
  await db.delete(lifestylePlans)
  await db.delete(lifestyleFactors)
  await db.delete(lifestyleWeightRecords)
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  await db.delete(profile)
  await client.close()
  rmSync(dataDir, { recursive: true, force: true })
})

function iso(day: number, hour = 10): string {
  return new Date(2026, 2, day, hour, 0, 0).toISOString()
}

async function post(handler: (req: Request) => Promise<Response>, body: unknown): Promise<{ status: number; body: Json }> {
  const res = await handler(
    new Request('http://localhost/api/lifestyle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as Json }
}

async function get(handler: (req: Request) => Promise<Response>, query: string): Promise<{ status: number; body: Json }> {
  const res = await handler(new Request(`http://localhost/api/lifestyle?${query}`))
  return { status: res.status, body: (await res.json()) as Json }
}

async function patch(handler: (req: Request) => Promise<Response>, body: unknown): Promise<{ status: number; body: Json }> {
  const res = await handler(
    new Request('http://localhost/api/lifestyle', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
  return { status: res.status, body: (await res.json()) as Json }
}

async function seedFactors(): Promise<void> {
  const res = await post(factorsPost, {
    userId: SEED_USER_ID,
    factors: [
      { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      { factor: 'weight', signal: 'present', evidenceNights: 7, actionable: true, rank: 2 },
      { factor: 'alcohol_sedative', signal: 'present', evidenceNights: 5, actionable: true, rank: 3 },
    ],
  })
  expect(res.status).toBe(200)
}

async function generatePlan(): Promise<Json> {
  const res = await post(plansPost, {
    userId: SEED_USER_ID,
    action: 'generate',
    weekStart: '2026-03-09',
    at: iso(9),
  })
  expect(res.status).toBe(200)
  return res.body
}

describe('BE-07 因素路由（FR-LIFE-01）', () => {
  it('POST 选择主攻并落库，GET 可读回', async () => {
    await seedFactors()
    const res = await get(factorsGet, `userId=${SEED_USER_ID}`)
    expect(res.status).toBe(200)
    expect(res.body.selection.primaryFactor).toBe('position')
    expect(res.body.selection.observationFactors).toEqual(['weight', 'alcohol_sedative'])
    expect(res.body.catalog).toHaveLength(6)
    expect(res.body.note).toContain('非医疗建议')
  })

  it('非法因素 400', async () => {
    const res = await post(factorsPost, {
      userId: SEED_USER_ID,
      factors: [{ factor: 'smoking', signal: 'present' }],
    })
    expect(res.status).toBe(400)
  })
})

describe('BE-07 计划路由（FR-LIFE-02/12）', () => {
  it('生成计划 ≤3 微任务，GET 回显任务/打卡/完成率', async () => {
    await seedFactors()
    const generated = await generatePlan()
    expect(generated.plan.weekStart).toBe('2026-03-09')
    expect(generated.plan.taskCount).toBe(3)
    expect(generated.tasks).toHaveLength(3)

    const res = await get(
      plansGet,
      `userId=${SEED_USER_ID}&weekStart=2026-03-09&at=${encodeURIComponent(iso(9))}`,
    )
    expect(res.status).toBe(200)
    expect(res.body.view.currentTasks).toHaveLength(3)
    expect(res.body.view.completion.completionRate).toBe(0)
  })

  it('调整计划：locked 任务带入；ended 后 409 冻结', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const locked = generated.tasks.find((task: Json) => task.factor === 'position')!
    const lockedRes = await patch(tasksPatch, {
      userId: SEED_USER_ID,
      taskId: locked.id,
      status: 'active',
      locked: true,
    })
    expect(lockedRes.status).toBe(200)
    expect(lockedRes.body.task.locked).toBe(true)

    const adjusted = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'adjust',
      weekStart: '2026-03-09',
      primaryFactor: 'weight',
      observationFactors: [],
      abilityLevel: 1,
      tasks: [
        {
          taskKey: 'weight-l1',
          factor: 'weight',
          actionText: '记下今天的晚餐时间',
          abilityLevel: 1,
          timeAnchor: 'after_dinner',
        },
      ],
      adjustmentReason: '改为主攻体重，保留用户锁定的体位任务',
    })
    expect(adjusted.status).toBe(200)
    expect(adjusted.body.plan.revision).toBe(2)
    expect(adjusted.body.carriedLockedTaskKeys).toContain(locked.taskKey)
    expect(
      adjusted.body.currentTasks.find((task: Json) => task.taskKey === locked.taskKey)?.locked,
    ).toBe(true)

    const ended = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'ended',
      reason: '本周提前结束',
    })
    expect(ended.status).toBe(200)

    const frozenAdjust = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'adjust',
      weekStart: '2026-03-09',
      abilityLevel: 3,
      adjustmentReason: '结束后再改',
    })
    expect(frozenAdjust.status).toBe(409)
    expect(frozenAdjust.body.error).toBe('plan_ended_frozen')

    const frozenTask = await patch(tasksPatch, {
      userId: SEED_USER_ID,
      taskId: locked.id,
      status: 'paused',
    })
    expect(frozenTask.status).toBe(409)
  })

  it('completed→active、ended→active 走非法迁移 400，不落到 500', async () => {
    await seedFactors()
    await generatePlan()
    const completed = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'completed',
      reason: '本周完成',
    })
    expect(completed.status).toBe(200)
    const completedToActive = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'active',
    })
    expect(completedToActive.status).toBe(400)
    expect(completedToActive.body.error).toBe('invalid_input')

    const ended = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'ended',
      reason: '用户结束',
    })
    expect(ended.status).toBe(200)
    const endedToActive = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'active',
    })
    expect(endedToActive.status).toBe(400)
    expect(endedToActive.body.error).toBe('invalid_input')
  })

  it('计划不存在 404；超过 3 个微任务 400', async () => {
    const missing = await get(
      plansGet,
      `userId=${SEED_USER_ID}&weekStart=2026-03-02&at=${encodeURIComponent(iso(2))}`,
    )
    expect(missing.status).toBe(404)

    await seedFactors()
    const tooMany = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'generate',
      weekStart: '2026-03-09',
      at: iso(9),
      tasks: [
        { taskKey: 'position-l1', factor: 'position', actionText: '侧卧' },
        { taskKey: 'position-l2', factor: 'position', actionText: '侧卧 2 分钟' },
        { taskKey: 'position-l3', factor: 'position', actionText: '检查姿势' },
        { taskKey: 'weight-l1', factor: 'weight', actionText: '记晚餐时间' },
      ],
    })
    expect(tooMany.status).toBe(400)
    expect(tooMany.body.error).toBe('task_limit_exceeded')
  })

  it('action=restore：恢复指定版本产生新 revision；版本不存在 400；ended 409', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const adjusted = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'adjust',
      weekStart: '2026-03-09',
      abilityLevel: 2,
      adjustmentReason: '升到 2 级再看执行情况',
    })
    expect(adjusted.status).toBe(200)
    expect(adjusted.body.plan.revision).toBe(2)

    const restored = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'restore',
      weekStart: '2026-03-09',
      targetRevision: 1,
    })
    expect(restored.status).toBe(200)
    expect(restored.body.targetRevision).toBe(1)
    expect(restored.body.plan.revision).toBe(3)
    expect(restored.body.currentTasks.map((task: Json) => task.taskKey).sort()).toEqual(
      generated.tasks.map((task: Json) => task.taskKey).sort(),
    )

    const list = await get(
      plansGet,
      `userId=${SEED_USER_ID}&weekStart=2026-03-09&at=${encodeURIComponent(iso(9))}`,
    )
    expect(list.status).toBe(200)
    expect(list.body.plans[0].revisions).toEqual([1, 2, 3])

    const missing = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'restore',
      weekStart: '2026-03-09',
      targetRevision: 99,
    })
    expect(missing.status).toBe(400)
    expect(missing.body.error).toBe('invalid_input')

    await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'ended',
      reason: '提前结束',
    })
    const frozen = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'restore',
      weekStart: '2026-03-09',
    })
    expect(frozen.status).toBe(409)
    expect(frozen.body.error).toBe('plan_ended_frozen')
  })
})

describe('BE-07 打卡路由（FR-LIFE-04/06）', () => {
  it('三态打卡返回 ≤2 句反馈；GET 返回断签评估', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const task = generated.tasks[0]!
    const res = await post(checkinsPost, {
      userId: SEED_USER_ID,
      taskId: task.id,
      at: iso(9, 22),
      checkinDate: '2026-03-09',
      status: 'done',
      hasDeviceData: false,
    })
    expect(res.status).toBe(200)
    expect(res.body.feedbackSentences).toBeLessThanOrEqual(2)
    expect(res.body.feedback).toContain('已记录')

    const list = await get(checkinsGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(9))}`)
    expect(list.status).toBe(200)
    expect(list.body.checkins).toHaveLength(1)
    expect(list.body.engagement.historicalCompletionRateShown).toBe(false)
  })

  it('6 并发同键打卡只落 1 行', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const task = generated.tasks[0]!
    const body = {
      userId: SEED_USER_ID,
      taskId: task.id,
      at: iso(9, 22),
      checkinDate: '2026-03-09',
      status: 'done',
    }
    const results = await Promise.all(Array.from({ length: 6 }, () => post(checkinsPost, body)))
    expect(results.every((res) => res.status === 200)).toBe(true)
    const { db } = await getSeededRuntimeDb()
    const rows = await db
      .select()
      .from(lifestyleCheckins)
      .where(eq(lifestyleCheckins.taskId, task.id))
    expect(rows).toHaveLength(1)
  })
})

describe('BE-07 提示路由（FR-LIFE-05）', () => {
  it('首次提示触达并计入全局配额；同日第二次 lifestyle_daily_cap', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const task = generated.tasks[0]!
    const first = await post(tipsPost, {
      userId: SEED_USER_ID,
      taskId: task.id,
      at: iso(12, 21),
    })
    expect(first.status).toBe(200)
    expect(first.body.delivered).toBe(true)
    expect(first.body.quota.counts.deliveredToday).toBe(1)
    expect(first.body.quota.remaining).toBe(1)
    expect(first.body.delivery.push).toBe('not_configured')

    const second = await post(tipsPost, {
      userId: SEED_USER_ID,
      taskId: task.id,
      at: iso(12, 22),
    })
    expect(second.status).toBe(200)
    expect(second.body.delivered).toBe(false)
    expect(second.body.suppressReason).toBe('lifestyle_daily_cap')
  })

  it('夜间提示不下发、不落库', async () => {
    await seedFactors()
    const generated = await generatePlan()
    const res = await post(tipsPost, {
      userId: SEED_USER_ID,
      taskId: generated.tasks[0]!.id,
      at: iso(12, 2),
    })
    expect(res.status).toBe(200)
    expect(res.body.suppressReason).toBe('quiet_hours')
    const { db } = await getSeededRuntimeDb()
    const rows = await db.select().from(reminderDispatchRecords)
    expect(rows).toHaveLength(0)
  })
})

describe('BE-07 归因路由（FR-LIFE-13）', () => {
  it('写入并读取归因：notCausal 固定 true，缺失字段 null', async () => {
    const saved = await post(attributionsPost, {
      userId: SEED_USER_ID,
      factor: 'position',
      periodStart: '2026-03-02',
      periodEnd: '2026-03-08',
    })
    expect(saved.status).toBe(200)
    expect(saved.body.attribution.notCausal).toBe(true)
    expect(saved.body.attribution.sampleNights).toBeNull()
    expect(saved.body.attribution.causalLabel).toBe('样本不足，只展示趋势，不构成因果结论。')

    const list = await get(attributionsGet, `userId=${SEED_USER_ID}&factor=position`)
    expect(list.status).toBe(200)
    expect(list.body.attributions).toHaveLength(1)
    expect(list.body.attributions[0].notCausal).toBe(true)
    expect(list.body.notCausalLabel).toContain('不构成因果结论')
  })

  it('非法入参 400（周期倒置 / 未知因素）', async () => {
    const reversed = await post(attributionsPost, {
      userId: SEED_USER_ID,
      factor: 'position',
      periodStart: '2026-03-09',
      periodEnd: '2026-03-02',
    })
    expect(reversed.status).toBe(400)

    const unknown = await post(attributionsPost, {
      userId: SEED_USER_ID,
      factor: 'smoking',
      periodStart: '2026-03-02',
      periodEnd: '2026-03-08',
    })
    expect(unknown.status).toBe(400)
  })
})

describe('BE-07 询问确认路由（FR-LIFE-06；0013）', () => {
  it('断签「这次先不做」确认后不再返回询问；改版后旧 ackKey 400 并重新判断', async () => {
    await seedFactors()
    const generated = await generatePlan()
    await post(checkinsPost, {
      userId: SEED_USER_ID,
      taskId: generated.tasks[0]!.id,
      at: iso(9, 22),
      checkinDate: '2026-03-09',
      status: 'done',
    })

    const before = await get(checkinsGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(12))}`)
    expect(before.status).toBe(200)
    expect(before.body.engagement.promptKind).toBe('interruption')
    expect(before.body.engagement.acknowledged).toBe(false)
    expect(typeof before.body.engagement.ackKey).toBe('string')

    const ack = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'ack',
      weekStart: '2026-03-09',
      kind: 'interruption_skip',
      ackKey: before.body.engagement.ackKey,
    })
    expect(ack.status).toBe(200)
    expect(ack.body.action).toBe('inserted')
    expect(ack.body.kind).toBe('interruption_skip')

    const after = await get(checkinsGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(12))}`)
    expect(after.body.engagement.acknowledged).toBe(true)
    expect(after.body.engagement.copy).toBeNull()
    expect(after.body.engagement.options).toEqual([])

    // 计划改版后 revision 变化，旧 ackKey 不能套到新版本
    await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'adjust',
      weekStart: '2026-03-09',
      abilityLevel: 2,
      adjustmentReason: '换一版更小的动作',
    })
    const stale = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'ack',
      weekStart: '2026-03-09',
      kind: 'interruption_skip',
      ackKey: before.body.engagement.ackKey,
    })
    expect(stale.status).toBe(400)
    expect(stale.body.error).toBe('invalid_input')

    const afterRevision = await get(
      checkinsGet,
      `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(12))}`,
    )
    expect(afterRevision.body.engagement.acknowledged).toBe(false)
    expect(afterRevision.body.engagement.copy).toContain('最近是不是太忙')
  })

  it('暂停期末恢复询问只确认一次；恢复 active 后重置', async () => {
    await seedFactors()
    await generatePlan()
    await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'paused',
      reason: '暂停一周',
    })

    const due = await get(checkinsGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(15))}`)
    expect(due.status).toBe(200)
    expect(due.body.engagement.promptKind).toBe('pause_resume')
    expect(due.body.engagement.acknowledged).toBe(false)
    expect(due.body.engagement.copy).toContain('计划暂停到本周末')

    const ack = await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'ack',
      weekStart: '2026-03-09',
      kind: 'pause_resume',
      ackKey: due.body.engagement.ackKey,
    })
    expect(ack.status).toBe(200)
    const afterAck = await get(checkinsGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(15))}`)
    expect(afterAck.body.engagement.copy).toBeNull()
    expect(afterAck.body.engagement.acknowledged).toBe(true)

    // 恢复 active 后重置；再次暂停到期末可重新询问
    await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'active',
      reason: '恢复计划',
    })
    await post(plansPost, {
      userId: SEED_USER_ID,
      action: 'status',
      weekStart: '2026-03-09',
      status: 'paused',
      reason: '再次暂停',
    })
    const pausedAgain = await get(
      checkinsGet,
      `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(15))}`,
    )
    expect(pausedAgain.body.engagement.promptKind).toBe('pause_resume')
    expect(pausedAgain.body.engagement.acknowledged).toBe(false)
  })
})

describe('BE-07 体重序列路由（FR-LIFE-09）', () => {
  it('POST 幂等写入；GET 按区间返回，缺失为 null 不写 0', async () => {
    const first = await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-02',
      weightKg: 72.5,
      source: 'manual',
    })
    expect(first.status).toBe(200)
    expect(first.body.action).toBe('inserted')
    expect(first.body.record.weightKg).toBe(72.5)

    const repeat = await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-02',
      weightKg: 72.5,
      source: 'manual',
    })
    expect(repeat.body.action).toBe('unchanged')

    const corrected = await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-02',
      weightKg: 72.1,
      source: 'manual',
    })
    expect(corrected.body.action).toBe('updated')
    expect(corrected.body.record.weightKg).toBe(72.1)

    const missing = await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-03',
      weightKg: null,
      source: 'wearable',
    })
    expect(missing.status).toBe(200)
    expect(missing.body.record.weightKg).toBeNull()

    // 区间外的记录不返回；缺失日期不补点
    await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-04-02',
      weightKg: 71.8,
      source: 'manual',
    })
    const list = await get(
      weightsGet,
      `userId=${SEED_USER_ID}&from=2026-03-01&to=2026-03-31`,
    )
    expect(list.status).toBe(200)
    expect(list.body.series.map((row: Json) => row.measuredDate)).toEqual([
      '2026-03-02',
      '2026-03-03',
    ])
    expect(list.body.series[1].weightKg).toBeNull()
    expect(list.body.note).toContain('不写 0')
  })

  it('weightKg=0/负数 400；非法来源 400；from 晚于 to 400', async () => {
    for (const weightKg of [0, -1]) {
      const res = await post(weightsPost, {
        userId: SEED_USER_ID,
        measuredDate: '2026-03-02',
        weightKg,
        source: 'manual',
      })
      expect(res.status).toBe(400)
    }
    const badSource = await post(weightsPost, {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-02',
      weightKg: 70,
      source: 'scale',
    })
    expect(badSource.status).toBe(400)

    const badRange = await get(
      weightsGet,
      `userId=${SEED_USER_ID}&from=2026-03-10&to=2026-03-01`,
    )
    expect(badRange.status).toBe(400)
    expect(badRange.body.error).toBe('invalid_input')
  })

  it('同日同来源 6 并发只落 1 行', async () => {
    const body = {
      userId: SEED_USER_ID,
      measuredDate: '2026-03-02',
      weightKg: 72.5,
      source: 'manual',
    }
    const results = await Promise.all(
      Array.from({ length: 6 }, () => post(weightsPost, body)),
    )
    expect(results.every((res) => res.status === 200)).toBe(true)
    expect(results.filter((res) => res.body.action === 'inserted')).toHaveLength(1)
    const { db } = await getSeededRuntimeDb()
    const rows = await db.select().from(lifestyleWeightRecords)
    expect(rows).toHaveLength(1)
  })
})

describe('BE-07 路由初始化与时间口径', () => {
  it('当前周计划 GET 在无计划时返回 plan=null，不写 0', async () => {
    const res = await get(plansGet, `userId=${SEED_USER_ID}&at=${encodeURIComponent(iso(9))}`)
    expect(res.status).toBe(200)
    expect(res.body.view).toBeNull()
    expect(res.body.plans).toEqual([])
    expect(localDateKey(new Date(2026, 2, 9))).toBe('2026-03-09')
  })
})
