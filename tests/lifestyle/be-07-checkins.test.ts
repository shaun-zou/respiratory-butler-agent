/**
 * BE-07 · 三态打卡、即时反馈与断签挫败保护（FR-LIFE-04/05/06）。
 *
 * 走真实 PGlite + DATA-03 迁移，锁定：
 * - 三态打卡与 ≤2 句反馈；无设备数据只说「已记录」；
 * - 同状态幂等、改状态更正保留首次 createdAt、10 并发同键只落 1 行；
 * - ended 计划不再接受打卡；
 * - 断签只做一次低压询问，三个平级选项，不展示历史完成率对比，文案不指责。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { lifestyleCheckins } from '@/lib/db/schema'
import {
  assessLifestyleEngagement,
  checkinLifestyleTask,
} from '@/lib/lifestyle/checkin-service'
import { generateLifestylePlan, setPlanStatusService, setTaskStatusService } from '@/lib/lifestyle/plan-service'
import { selectLifestyleFactors } from '@/lib/lifestyle/factor-service'
import {
  assertCompliantLifestyleCopy,
  sentenceCount,
} from '@/lib/lifestyle/copy'
import { addDays, localDateKey, mondayOf, parseLocalDate } from '@/lib/lifestyle/calendar'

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

async function planFor(userId: string) {
  const today = localDateKey(new Date())
  const at = parseLocalDate(today)
  await selectLifestyleFactors(db, {
    userId,
    factors: [
      { factor: 'position', signal: 'present', evidenceNights: 7, actionable: true, rank: 1 },
      { factor: 'weight', signal: 'present', evidenceNights: 5, actionable: true, rank: 2 },
      { factor: 'alcohol_sedative', signal: 'present', evidenceNights: 5, actionable: true, rank: 3 },
    ],
  })
  return generateLifestylePlan(db, {
    userId,
    at,
    weekStart: mondayOf(today),
    primaryFactor: 'position',
    observationFactors: ['weight', 'alcohol_sedative'],
    abilityLevel: 1,
  })
}

describe('BE-07 三态打卡（FR-LIFE-04）', () => {
  it('done / not_done / alternative 三态都能打卡，反馈 ≤2 句且不含禁用表述', async () => {
    const userId = 'u-be07-c-three'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const cases = ['done', 'not_done', 'alternative'] as const
    for (const [index, status] of cases.entries()) {
      const task = plan.tasks[index]!
      const result = await checkinLifestyleTask(db, {
        userId,
        taskId: task.id,
        at: parseLocalDate(today),
        checkinDate: today,
        status,
        note: status === 'alternative' ? '改成睡前做' : null,
        evidenceStatus: status === 'done' ? 'consistent' : null,
      })
      expect(result.checkin.status).toBe(status)
      expect(result.feedbackSentences).toBeLessThanOrEqual(2)
      assertCompliantLifestyleCopy(result.feedback)
      assertCompliantLifestyleCopy(result.copy)
    }
  })

  it('无设备数据：evidenceStatus=no_device_data，反馈只说「已记录」并说明下次再看', async () => {
    const userId = 'u-be07-c-nodevice'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const result = await checkinLifestyleTask(db, {
      userId,
      taskId: plan.tasks[0]!.id,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'done',
      hasDeviceData: false,
    })
    expect(result.checkin.evidenceStatus).toBe('no_device_data')
    expect(result.feedback).toContain('已记录')
    expect(result.feedback).toContain('没有可对比的设备数据')
    expect(result.feedback).not.toMatch(/有效|改善|降低/)
  })

  it('同状态重复提交幂等；改状态视为当天更正，保留首次 createdAt', async () => {
    const userId = 'u-be07-c-idempotent'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const taskId = plan.tasks[0]!.id
    const first = await checkinLifestyleTask(db, {
      userId,
      taskId,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'done',
    })
    const second = await checkinLifestyleTask(db, {
      userId,
      taskId,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'done',
    })
    expect(second.action).toBe('unchanged')
    expect(second.checkin.id).toBe(first.checkin.id)
    expect(second.checkin.createdAt.getTime()).toBe(first.checkin.createdAt.getTime())

    const corrected = await checkinLifestyleTask(db, {
      userId,
      taskId,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'not_done',
    })
    expect(corrected.action).toBe('updated')
    expect(corrected.checkin.status).toBe('not_done')
    expect(corrected.checkin.createdAt.getTime()).toBe(first.checkin.createdAt.getTime())
    expect(corrected.checkin.updatedAt.getTime()).toBeGreaterThanOrEqual(first.checkin.updatedAt.getTime())
  })

  it('10 并发同键打卡：全部成功且只落 1 行', async () => {
    const userId = 'u-be07-c-concurrent'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const taskId = plan.tasks[0]!.id
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        checkinLifestyleTask(db, {
          userId,
          taskId,
          at: parseLocalDate(today),
          checkinDate: today,
          status: 'done',
        }),
      ),
    )
    expect(results).toHaveLength(10)
    const rows = await db
      .select()
      .from(lifestyleCheckins)
      .where(eq(lifestyleCheckins.taskId, taskId))
    expect(rows).toHaveLength(1)
  })

  it('ended 计划冻结：不再接受新打卡', async () => {
    const userId = 'u-be07-c-ended'
    const plan = await planFor(userId)
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'ended',
      reason: '本周提前结束',
    })
    await expect(
      checkinLifestyleTask(db, {
        userId,
        taskId: plan.tasks[0]!.id,
        at: new Date(),
        status: 'done',
      }),
    ).rejects.toThrow(/已结束/)
  })
})

describe('BE-07 断签与挫败保护（FR-LIFE-06）', () => {
  it('连续 ≥3 天无打卡：只给一次低压询问、三个平级选项，不指责', async () => {
    const userId = 'u-be07-c-interrupted'
    await planFor(userId)
    const today = localDateKey(new Date())
    const future = parseLocalDate(addDays(today, 3))
    const result = await assessLifestyleEngagement(db, { userId, at: future })
    expect(result.interrupted).toBe(true)
    expect(result.daysWithoutCheckin).toBeGreaterThanOrEqual(3)
    expect(result.lastCheckinDate).toBeNull()
    expect(result.copy).toBe('最近是不是太忙？要不要把计划减到一件。')
    assertCompliantLifestyleCopy(result.copy!)
    expect(result.options.map((option) => option.key)).toEqual([
      'pause_week',
      'smaller_task',
      'skip_for_now',
    ])
    expect(result.historicalCompletionRateShown).toBe(false)
    expect(result.copy).not.toMatch(/连续中断|失败|又没做|完成率/)
  })

  it('今天有打卡：不触发中断询问，copy 为 null', async () => {
    const userId = 'u-be07-c-ontrack'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    await checkinLifestyleTask(db, {
      userId,
      taskId: plan.tasks[0]!.id,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'done',
    })
    const result = await assessLifestyleEngagement(db, {
      userId,
      at: parseLocalDate(today),
    })
    expect(result.interrupted).toBe(false)
    expect(result.lastCheckinDate).toBe(today)
    expect(result.copy).toBeNull()
    expect(result.options).toEqual([])
  })

  it('计划暂停/完成/结束：不再催办，也不在每次 GET 重复暂停文案', async () => {
    const userId = 'u-be07-c-paused'
    const plan = await planFor(userId)
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'paused',
      reason: '用户出差',
    })
    const at = parseLocalDate(addDays(localDateKey(new Date()), 10))
    const first = await assessLifestyleEngagement(db, { userId, at })
    const second = await assessLifestyleEngagement(db, { userId, at })
    expect(first.planStatus).toBe('paused')
    expect(first.interrupted).toBe(false)
    expect(first.copy).toBeNull()
    expect(second.copy).toBeNull()
    expect(first.options).toEqual([])

    const completedUser = 'u-be07-c-completed'
    const completed = await planFor(completedUser)
    await setPlanStatusService(db, {
      userId: completedUser,
      weekStart: completed.weekStart,
      status: 'completed',
      reason: '本周完成',
    })
    const completedResult = await assessLifestyleEngagement(db, {
      userId: completedUser,
      at: parseLocalDate(addDays(localDateKey(new Date()), 10)),
    })
    expect(completedResult.planStatus).toBe('completed')
    expect(completedResult.interrupted).toBe(false)
    expect(completedResult.copy).toBeNull()
    expect(completedResult.options).toEqual([])
  })

  it('没有计划：字段一律 null，不写 0', async () => {
    const result = await assessLifestyleEngagement(db, {
      userId: 'u-be07-c-noplan',
      at: new Date(),
    })
    expect(result.weekStart).toBeNull()
    expect(result.daysWithoutCheckin).toBeNull()
    expect(result.lastCheckinDate).toBeNull()
    expect(result.copy).toBeNull()
  })
})

describe('BE-07 反馈长度与文案合规', () => {
  it('所有反馈不超过 2 句，且不含承诺/诊断/因果/负向激励词', async () => {
    const userId = 'u-be07-c-copy'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const statuses = ['done', 'not_done', 'alternative'] as const
    for (const [index, status] of statuses.entries()) {
      const result = await checkinLifestyleTask(db, {
        userId,
        taskId: plan.tasks[index]!.id,
        at: parseLocalDate(today),
        checkinDate: today,
        status,
        evidenceStatus: index === 0 ? 'consistent' : index === 1 ? 'mismatch' : null,
      })
      expect(sentenceCount(result.feedback)).toBeLessThanOrEqual(2)
      assertCompliantLifestyleCopy(result.feedback)
    }
  })

  it('done + mismatch：温和指出不一致，以设备数据为准，不指责', async () => {
    const userId = 'u-be07-c-mismatch'
    const plan = await planFor(userId)
    const today = localDateKey(new Date())
    const result = await checkinLifestyleTask(db, {
      userId,
      taskId: plan.tasks[0]!.id,
      at: parseLocalDate(today),
      checkinDate: today,
      status: 'done',
      evidenceStatus: 'mismatch',
    })
    expect(result.feedback).toContain('设备数据和打卡不一致')
    expect(result.feedback).toContain('以设备数据为准')
    expect(result.feedback).not.toMatch(/失败|又没做|不诚实|骗/)
    expect(sentenceCount(result.feedback)).toBeLessThanOrEqual(2)
    assertCompliantLifestyleCopy(result.feedback)
  })

  it('retired 任务拒绝打卡：400，不落新记录', async () => {
    const userId = 'u-be07-c-retired'
    const plan = await planFor(userId)
    const task = plan.tasks[0]!
    await setTaskStatusService(db, { userId, taskId: task.id, status: 'retired' })
    const today = localDateKey(new Date())
    await expect(
      checkinLifestyleTask(db, {
        userId,
        taskId: task.id,
        at: parseLocalDate(today),
        checkinDate: today,
        status: 'done',
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
    const rows = await db
      .select()
      .from(lifestyleCheckins)
      .where(eq(lifestyleCheckins.taskId, task.id))
    expect(rows).toHaveLength(0)
  })
})
