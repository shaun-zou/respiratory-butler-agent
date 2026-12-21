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
import { and, eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { lifestyleCheckins, lifestyleEngagementAcks } from '@/lib/db/schema'
import {
  acknowledgeLifestyleEngagement,
  assessLifestyleEngagement,
  checkinLifestyleTask,
} from '@/lib/lifestyle/checkin-service'
import {
  adjustLifestylePlan,
  generateLifestylePlan,
  setPlanStatusService,
  setTaskStatusService,
} from '@/lib/lifestyle/plan-service'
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

  it('计划暂停未到期末：不催办也不重复暂停文案；完成/结束同样不催办', async () => {
    const userId = 'u-be07-c-paused'
    const plan = await planFor(userId)
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'paused',
      reason: '用户出差',
    })
    const today = localDateKey(new Date())
    // 期末（所在周周日）之前不返回暂停恢复询问，避免每次 GET 重复
    const first = await assessLifestyleEngagement(db, { userId, at: parseLocalDate(today) })
    const second = await assessLifestyleEngagement(db, { userId, at: parseLocalDate(today) })
    expect(first.planStatus).toBe('paused')
    expect(first.interrupted).toBe(false)
    expect(first.copy).toBeNull()
    expect(first.promptKind).toBeNull()
    expect(first.ackKey).toBeNull()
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
    expect(completedResult.promptKind).toBeNull()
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

describe('BE-07 询问确认留痕（FR-LIFE-06；0013）', () => {
  it('断签选「这次先不做」后本 revision 不再询问；改版后重新按规则判断', async () => {
    const userId = 'u-be07-c-ack-skip'
    const today = localDateKey(new Date())
    const plan = await planFor(userId)
    const future = parseLocalDate(addDays(today, 3))

    const before = await assessLifestyleEngagement(db, { userId, at: future })
    expect(before.promptKind).toBe('interruption')
    expect(before.acknowledged).toBe(false)
    expect(before.ackKey).toBe(`${plan.plan.id}|1|interruption_skip`)

    const ack = await acknowledgeLifestyleEngagement(db, {
      userId,
      weekStart: plan.weekStart,
      kind: 'interruption_skip',
      ackKey: before.ackKey!,
      at: future,
    })
    expect(ack.action).toBe('inserted')
    expect(ack.planRevision).toBe(1)

    const after = await assessLifestyleEngagement(db, { userId, at: future })
    expect(after.acknowledged).toBe(true)
    expect(after.copy).toBeNull()
    expect(after.options).toEqual([])
    // 只留痕不改判定事实：仍然记录断签天数，用于页面轻提示
    expect(after.interrupted).toBe(true)

    // 计划改版（revision 变化）后旧确认不匹配，重新按规则询问
    const adjusted = await adjustLifestylePlan(db, {
      userId,
      weekStart: plan.weekStart,
      abilityLevel: 2,
      adjustmentReason: '用户想再试一版更小的动作',
    })
    expect(adjusted.plan.revision).toBe(2)
    const afterRevision = await assessLifestyleEngagement(db, { userId, at: future })
    expect(afterRevision.acknowledged).toBe(false)
    expect(afterRevision.copy).toBe('最近是不是太忙？要不要把计划减到一件。')
    expect(afterRevision.ackKey).toBe(`${plan.plan.id}|2|interruption_skip`)
  })

  it('ackKey 与当前版本不一致 400；重复/并发确认幂等只落 1 行', async () => {
    const userId = 'u-be07-c-ack-idempotent'
    const today = localDateKey(new Date())
    const plan = await planFor(userId)
    const future = parseLocalDate(addDays(today, 3))
    const before = await assessLifestyleEngagement(db, { userId, at: future })

    await expect(
      acknowledgeLifestyleEngagement(db, {
        userId,
        weekStart: plan.weekStart,
        kind: 'interruption_skip',
        ackKey: `${plan.plan.id}|2|interruption_skip`,
        at: future,
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })

    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        acknowledgeLifestyleEngagement(db, {
          userId,
          weekStart: plan.weekStart,
          kind: 'interruption_skip',
          ackKey: before.ackKey!,
          at: future,
        }),
      ),
    )
    expect(results.filter((result) => result.action === 'inserted')).toHaveLength(1)
    expect(results.filter((result) => result.action === 'unchanged')).toHaveLength(5)

    const rows = await db
      .select()
      .from(lifestyleEngagementAcks)
      .where(
        and(
          eq(lifestyleEngagementAcks.userId, userId),
          eq(lifestyleEngagementAcks.planId, plan.plan.id),
        ),
      )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.kind).toBe('interruption_skip')
    expect(rows[0]!.ackKey).toBe(before.ackKey)
  })

  it('暂停期末只给一次恢复询问；确认后不再重复；恢复 active 后重置', async () => {
    const userId = 'u-be07-c-ack-pause'
    const today = localDateKey(new Date())
    const plan = await planFor(userId)
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'paused',
      reason: '用户想先停一周',
    })
    const dueAt = parseLocalDate(addDays(today, 10))

    const due = await assessLifestyleEngagement(db, { userId, at: dueAt })
    expect(due.planStatus).toBe('paused')
    expect(due.promptKind).toBe('pause_resume')
    expect(due.copy).toBe('计划暂停到本周末，想继续的话可以随时恢复。')
    expect(due.options.map((option) => option.key)).toEqual(['resume_plan', 'keep_paused'])
    expect(due.acknowledged).toBe(false)

    const ack = await acknowledgeLifestyleEngagement(db, {
      userId,
      weekStart: plan.weekStart,
      kind: 'pause_resume',
      ackKey: due.ackKey!,
      at: dueAt,
    })
    expect(ack.action).toBe('inserted')

    const afterAck = await assessLifestyleEngagement(db, { userId, at: dueAt })
    expect(afterAck.acknowledged).toBe(true)
    expect(afterAck.copy).toBeNull()
    expect(afterAck.options).toEqual([])
    expect((await assessLifestyleEngagement(db, { userId, at: dueAt })).copy).toBeNull()

    // 恢复 active 时清除暂停恢复确认
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'active',
      reason: '用户恢复计划',
    })
    const active = await assessLifestyleEngagement(db, { userId, at: dueAt })
    expect(active.planStatus).toBe('active')
    expect(active.promptKind).toBe('interruption')

    // 再次暂停到期末：重新可以询问一次
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'paused',
      reason: '再次暂停',
    })
    const pausedAgain = await assessLifestyleEngagement(db, { userId, at: dueAt })
    expect(pausedAgain.promptKind).toBe('pause_resume')
    expect(pausedAgain.acknowledged).toBe(false)
    expect(pausedAgain.copy).toBe('计划暂停到本周末，想继续的话可以随时恢复。')
  })

  it('没有对应询问时拒绝确认：未到期暂停 / 非 active 断签 400', async () => {
    const userId = 'u-be07-c-ack-invalid'
    const today = localDateKey(new Date())
    const plan = await planFor(userId)

    // 计划 active 且今天有活动：没有断签询问
    await expect(
      acknowledgeLifestyleEngagement(db, {
        userId,
        weekStart: plan.weekStart,
        kind: 'interruption_skip',
        at: parseLocalDate(today),
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })

    // 暂停但未到期末：没有恢复询问
    await setPlanStatusService(db, {
      userId,
      weekStart: plan.weekStart,
      status: 'paused',
      reason: '临时暂停',
    })
    await expect(
      acknowledgeLifestyleEngagement(db, {
        userId,
        weekStart: plan.weekStart,
        kind: 'pause_resume',
        at: parseLocalDate(today),
      }),
    ).rejects.toMatchObject({ code: 'invalid_input', status: 400 })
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
