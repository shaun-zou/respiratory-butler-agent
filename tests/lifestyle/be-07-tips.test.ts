/**
 * BE-07 · 生活方式提示时机与打扰控制（FR-LIFE-05）。
 *
 * 走真实 PGlite + DATA-03/RE-03 迁移，锁定：
 * - 每日 ≤1 条；第二次同一天直接 lifestyle_daily_cap；
 * - 提示计入全局非安全类提醒配额（占用 RE-03 槽位，剩余额度下降）；
 * - 全局额度用尽时提示降级为 budget；
 * - 夜间 23:30–07:00 不下发、不落库、不占配额；
 * - 次日可再次提示（提示类型按日派生，不被 48h 同类冷却拦截）；
 * - 10 并发同键只触达 1 条；无真实推送通道。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { reminderDispatchRecords } from '@/lib/db/schema'
import { dispatchLifestyleTip } from '@/lib/lifestyle/tip-service'
import { generateLifestylePlan, setPlanStatusService } from '@/lib/lifestyle/plan-service'
import { checkinLifestyleTask } from '@/lib/lifestyle/checkin-service'
import { selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import { dispatchNotification } from '@/lib/monitor/notification-quota'
import { assertCompliantLifestyleCopy } from '@/lib/lifestyle/copy'
import type { LifestyleTaskRow } from '@/lib/lifestyle/plans'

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

const WEEK = '2026-03-09'
// 体位任务锚点是睡前（21–24），提示测试统一用 21:30
const AT_DAY = new Date(2026, 2, 12, 21, 30, 0)

async function planFor(userId: string): Promise<{ planId: number; task: LifestyleTaskRow }> {
  await selectLifestyleFactors(db, {
    userId,
    factors: [
      { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      { factor: 'weight', signal: 'present', evidenceNights: 5, actionable: true, rank: 2 },
    ],
  })
  const generated = await generateLifestylePlan(db, {
    userId,
    at: new Date(2026, 2, 11, 10, 0, 0),
    weekStart: WEEK,
    primaryFactor: 'position',
    observationFactors: ['weight'],
    abilityLevel: 1,
  })
  return {
    planId: generated.plan.id,
    task: generated.tasks.find((row) => row.factor === 'position') ?? generated.tasks[0]!,
  }
}

async function records(userId: string, localDate: string) {
  return db
    .select()
    .from(reminderDispatchRecords)
    .where(
      and(
        eq(reminderDispatchRecords.userId, userId),
        eq(reminderDispatchRecords.localDate, localDate),
      ),
    )
}

describe('BE-07 生活方式提示（FR-LIFE-05）', () => {
  it('晚间首次提示触达：计入全局配额，剩余额度下降；文案不含疗效承诺', async () => {
    const userId = 'u-be07-t-first'
    const { task } = await planFor(userId)
    const result = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(result.delivered).toBe(true)
    expect(result.suppressReason).toBeNull()
    expect(result.tip?.taskId).toBe(task.id)
    expect(result.tip?.factorLabel).toBe('体位（侧卧）')
    expect(result.quota).toMatchObject({
      counts: { deliveredToday: 1, urgentToday: 0, sameTypeToday: 1 },
      remaining: 1,
      urgentRemaining: 1,
      intensity: 'normal',
      dailyCap: 2,
    })
    expect(result.record).toMatchObject({ action: 'inserted', decision: 'delivered' })
    expect(result.delivery).toMatchObject({ inApp: true, push: 'not_configured', actuallyPushed: false })
    assertCompliantLifestyleCopy(result.copy)
    assertCompliantLifestyleCopy(result.tip!.actionText)
  })

  it('同一天第二次提示：lifestyle_daily_cap，不新增落库、不重复触达', async () => {
    const userId = 'u-be07-t-cap'
    const { task } = await planFor(userId)
    const first = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(first.delivered).toBe(true)
    const second = await dispatchLifestyleTip(db, {
      userId,
      at: new Date(2026, 2, 12, 22, 0, 0),
      taskId: task.id,
    })
    expect(second.delivered).toBe(false)
    expect(second.suppressReason).toBe('lifestyle_daily_cap')
    expect(second.copy).toContain('今天已经有生活方式提示')
    const rows = await records(userId, '2026-03-12')
    expect(rows).toHaveLength(1)
  })

  it('次日可再次提示：提示类型按日派生，不受 48h 同类冷却拦截', async () => {
    const userId = 'u-be07-t-nextday'
    const { task } = await planFor(userId)
    const day1 = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(day1.delivered).toBe(true)
    const day2 = await dispatchLifestyleTip(db, {
      userId,
      at: new Date(2026, 2, 13, 21, 30, 0),
      taskId: task.id,
    })
    expect(day2.delivered).toBe(true)
    expect(day2.suppressReason).toBeNull()
    expect(day2.quota?.counts.deliveredToday).toBe(1)
  })

  it('提示占用全局 2 条预算：再发一条非生活方式提醒后额度归零，第三条被 budget 抑制', async () => {
    const userId = 'u-be07-t-global'
    const { task } = await planFor(userId)
    const tip = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(tip.delivered).toBe(true)

    const other = await dispatchNotification(db, {
      userId,
      level: 'LA-2',
      type: 'leak_nights',
      nightDate: '2026-03-11',
      at: new Date(2026, 2, 12, 11, 0, 0),
      quality: 'A',
    })
    expect(other.dispatch.decision.deliver).toBe(true)
    expect(other.quota.counts.deliveredToday).toBe(2)
    expect(other.quota.remaining).toBe(0)

    const third = await dispatchNotification(db, {
      userId,
      level: 'LA-2',
      type: 'usage_short',
      nightDate: '2026-03-11',
      at: new Date(2026, 2, 12, 12, 0, 0),
      quality: 'A',
    })
    expect(third.dispatch.decision.deliver).toBe(false)
    expect(third.dispatch.decision.suppressReason).toBe('budget')
  })

  it('全局额度已满时，生活方式提示降级为 budget，不落 delivered 行', async () => {
    const userId = 'u-be07-t-budget'
    const { task } = await planFor(userId)
    await dispatchNotification(db, {
      userId,
      level: 'LA-2',
      type: 'leak_nights',
      nightDate: '2026-03-11',
      at: new Date(2026, 2, 12, 8, 0, 0),
      quality: 'A',
    })
    await dispatchNotification(db, {
      userId,
      level: 'LA-2',
      type: 'usage_short',
      nightDate: '2026-03-11',
      at: new Date(2026, 2, 12, 9, 0, 0),
      quality: 'A',
    })
    const result = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(result.delivered).toBe(false)
    expect(result.suppressReason).toBe('budget')
    expect(result.quota?.remaining).toBe(0)
    expect(result.record).toMatchObject({ action: 'skipped', decision: null })
  })

  it('夜间 23:30–07:00：不下发、不落库、不占配额', async () => {
    const userId = 'u-be07-t-quiet'
    const { task } = await planFor(userId)
    const result = await dispatchLifestyleTip(db, {
      userId,
      at: new Date(2026, 2, 12, 2, 0, 0),
      taskId: task.id,
    })
    expect(result.delivered).toBe(false)
    expect(result.suppressReason).toBe('quiet_hours')
    expect(result.quota).toBeNull()
    expect(await records(userId, '2026-03-12')).toHaveLength(0)
  })

  it('计划暂停/无计划：不生成提示', async () => {
    const pausedUser = 'u-be07-t-paused'
    const { planId } = await planFor(pausedUser)
    await setPlanStatusService(db, {
      userId: pausedUser,
      weekStart: WEEK,
      status: 'paused',
      reason: '出差',
    })
    const paused = await dispatchLifestyleTip(db, { userId: pausedUser, at: AT_DAY })
    expect(paused.suppressReason).toBe('plan_paused')

    const none = await dispatchLifestyleTip(db, { userId: 'u-be07-t-noplan', at: AT_DAY })
    expect(none.suppressReason).toBe('no_task')
    expect(planId).toBeGreaterThan(0)
  })

  it('显式 taskId 也不能绕过时间锚点：未到点返回 no_due_task', async () => {
    const userId = 'u-be07-t-anchor'
    const { task } = await planFor(userId)
    const result = await dispatchLifestyleTip(db, {
      userId,
      at: new Date(2026, 2, 12, 10, 0, 0),
      taskId: task.id,
    })
    expect(result.delivered).toBe(false)
    expect(result.suppressReason).toBe('no_due_task')
    expect(await records(userId, '2026-03-12')).toHaveLength(0)
  })

  it('显式 taskId 也不能绕过当天未打卡：已打卡返回 already_checked_in', async () => {
    const userId = 'u-be07-t-checked'
    const { task } = await planFor(userId)
    await checkinLifestyleTask(db, {
      userId,
      taskId: task.id,
      at: AT_DAY,
      checkinDate: '2026-03-12',
      status: 'done',
    })
    const result = await dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })
    expect(result.delivered).toBe(false)
    expect(result.suppressReason).toBe('already_checked_in')
    expect(result.copy).toContain('已经记过')
    expect(await records(userId, '2026-03-12')).toHaveLength(0)
  })

  it('不同 nightDate 并发：服务端按 at 派生本地日，仍只触达 1 条', async () => {
    const userId = 'u-be07-t-nightdate'
    const { task } = await planFor(userId)
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        dispatchLifestyleTip(db, {
          userId,
          at: AT_DAY,
          taskId: task.id,
          nightDate: index % 2 === 0 ? '2026-03-01' : '2026-12-31',
        }),
      ),
    )
    expect(results.filter((item) => item.delivered)).toHaveLength(1)
    expect(results.every((item) => item.localDate === '2026-03-12')).toBe(true)
    expect(results.filter((item) => item.suppressReason === 'lifestyle_daily_cap')).toHaveLength(5)
    expect(await records(userId, '2026-03-12')).toHaveLength(1)
  })

  it('10 并发同键只触达 1 条，其余为 lifestyle_daily_cap', async () => {
    const userId = 'u-be07-t-concurrent'
    const { task } = await planFor(userId)
    const results = await Promise.all(
      Array.from({ length: 10 }, () => dispatchLifestyleTip(db, { userId, at: AT_DAY, taskId: task.id })),
    )
    expect(results.filter((item) => item.delivered)).toHaveLength(1)
    expect(results.filter((item) => item.suppressReason === 'lifestyle_daily_cap')).toHaveLength(9)
    expect(await records(userId, '2026-03-12')).toHaveLength(1)
  })
})
