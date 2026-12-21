/**
 * BE-08 · 通知配额与免打扰服务（M2-3；FR-MON-08/09、FR-PREP-08；AC-19）。
 *
 * 走真实 PGlite + 真实迁移，锁定：
 * - 有效静默 = 固定夜间 23:30–07:00 ∪ 自定义窗口（2026-12-21 裁决，自定义只能加严）；
 * - 关闭自定义（起止相同）后 02:00 的 LA-2/LA-3 仍只落库；日间自定义关闭后立即恢复触达；
 * - 超限降级复用 RE-03 档位/配额槽位/LA-4 上限，不另起一套；
 * - 跨设备一致性按服务端数据库口径：并发同键只落 1 行、不同键不超发、两设备读到同一份余量；
 * - 自定义窗口内夜间 LA-4 仍只按穿透白名单判定；
 * - 无真实推送通道：push 恒为 not_configured；缺失一律 null，不写 0。
 *
 * 不改阈值数值、不改 guard/ 判定、不改 AR-09 夜间不穿透与血氧 88 / 12 去重。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { profile, reminderDispatchRecords, reminderQuotaSlots } from '@/lib/db/schema'
import {
  dispatchNotification,
  loadNotificationQuotaState,
  loadReminderPreference,
  type NotificationDispatchInput,
} from '@/lib/monitor/notification-quota'

const USER = 'u-be08'
const NIGHT = '2026-03-11'

let db: Db
let close: () => Promise<void>

beforeAll(async () => {
  const created = await createDb({ migrateOnCreate: true })
  db = created.db
  close = () => created.client.close()
})

beforeEach(async () => {
  await db.delete(reminderDispatchRecords)
  await db.delete(reminderQuotaSlots)
  await db.delete(profile)
})

afterAll(async () => {
  await close()
})

function at(h: number, m = 0, day = 12): Date {
  return new Date(2026, 2, day, h, m, 0, 0)
}

function input(over: Partial<NotificationDispatchInput> = {}): NotificationDispatchInput {
  return {
    userId: USER,
    level: 'LA-2',
    type: 'leak_nights',
    reason: null,
    nightDate: NIGHT,
    at: at(10),
    quality: 'A',
    ...over,
  }
}

/** 写入用户自定义提醒设置（四块结构沿用 profile/config，只用 reminder 块） */
async function setProfile(
  quietStart: string,
  quietEnd: string,
  frequency: 'low' | 'normal' | 'high' = 'normal',
): Promise<void> {
  await db.delete(profile).where(eq(profile.userId, USER))
  await db.insert(profile).values({
    userId: USER,
    reminderRules: {
      config: {
        sleep: { start: '23:30', end: '07:00' },
        goal: { type: 'recommended' },
        reminder: { quietStart, quietEnd, frequency },
        style: 'brief',
        history: [],
      },
    },
  })
}

async function rows() {
  return db.select().from(reminderDispatchRecords)
}

describe('BE-08 自定义免打扰边界（profile 驱动）', () => {
  it('无档案：缺省 23:30–07:00，来源 default，02:00 只落库', async () => {
    const preference = await loadReminderPreference(db, USER)
    expect(preference).toEqual({
      frequency: null,
      quiet: { window: { start: '23:30', end: '07:00' }, source: 'default', enabled: true },
    })

    const res = await dispatchNotification(db, input({ type: 'default_quiet', at: at(2) }))
    expect(res.dispatch.decision.suppressReason).toBe('silent')
    expect(res.dispatch.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
    expect(res.quota.quiet).toMatchObject({ start: '23:30', end: '07:00', source: 'default', enabled: true, active: true })
    expect(res.quota.window).toBe('quiet')
    expect(res.quota.counts.deliveredToday).toBe(0)
  })

  it('自定义 01:00–05:00（夜间子集）：23:29 触达 / 23:30 静默 / 04:59 静默 / 07:00 触达', async () => {
    await setProfile('01:00', '05:00')

    const before = await dispatchNotification(db, input({ type: 't-2329', at: at(23, 29) }))
    expect(before.dispatch.decision.deliver).toBe(true)
    expect(before.dispatch.decision.window).toBe('daytime')

    const nightStart = await dispatchNotification(db, input({ type: 't-2330', at: at(23, 30) }))
    expect(nightStart.dispatch.decision.suppressReason).toBe('silent')
    expect(nightStart.dispatch.decision.window).toBe('quiet')

    const customInside = await dispatchNotification(db, input({ type: 't-0459', at: at(4, 59) }))
    expect(customInside.dispatch.decision.suppressReason).toBe('silent')

    // 05:00 已过自定义窗口，但仍在固定夜间区间内：不得触达（只能加严）
    const beforeNightEnd = await dispatchNotification(db, input({ type: 't-0500', at: at(5, 0) }))
    expect(beforeNightEnd.dispatch.decision.deliver).toBe(false)
    expect(beforeNightEnd.dispatch.decision.suppressReason).toBe('silent')

    const afterNightEnd = await dispatchNotification(db, input({ type: 't-0700', at: at(7, 0) }))
    expect(afterNightEnd.dispatch.decision.deliver).toBe(true)
    expect(afterNightEnd.dispatch.decision.window).toBe('daytime')
    expect(afterNightEnd.quota.remaining).toBe(0)

    const state = await loadNotificationQuotaState(db, { userId: USER, at: at(2) })
    expect(state.quiet).toMatchObject({
      start: '01:00',
      end: '05:00',
      source: 'profile',
      enabled: true,
      active: true,
      night: { start: '23:30', end: '07:00' },
    })
    expect(state.quiet.nextResumeAt?.getTime()).toBe(at(7, 0).getTime())
    expect(state.window).toBe('quiet')

    const resumeState = await loadNotificationQuotaState(db, { userId: USER, at: at(8) })
    expect(resumeState.quiet.active).toBe(false)
    expect(resumeState.quiet.nextResumeAt).toBeNull()
    expect(resumeState.window).toBe('daytime')
  })

  it('日间自定义 13:00–14:00 加严：13:30 只落库，14:00 恢复触达', async () => {
    await setProfile('13:00', '14:00')

    const quiet = await dispatchNotification(db, input({ type: 'day-1330', at: at(13, 30) }))
    expect(quiet.dispatch.decision.suppressReason).toBe('silent')
    expect(quiet.dispatch.decision.window).toBe('quiet')
    expect(quiet.dispatch.record).toMatchObject({ action: 'inserted', decision: 'recorded' })

    const open = await dispatchNotification(db, input({ type: 'day-1400', at: at(14, 0) }))
    expect(open.dispatch.decision.deliver).toBe(true)
    expect(open.dispatch.decision.window).toBe('daytime')
  })

  it('非法自定义取值：整体回落缺省并标 default', async () => {
    await db.delete(profile).where(eq(profile.userId, USER))
    await db.insert(profile).values({
      userId: USER,
      reminderRules: { config: { reminder: { quietStart: '25:00', quietEnd: '07:00', frequency: 'normal' } } },
    })
    const preference = await loadReminderPreference(db, USER)
    expect(preference).toEqual({
      frequency: null,
      quiet: { window: { start: '23:30', end: '07:00' }, source: 'default', enabled: true },
    })
    const res = await dispatchNotification(db, input({ type: 'bad-config', at: at(2) }))
    expect(res.dispatch.decision.suppressReason).toBe('silent')
  })
})

describe('BE-08 免打扰可恢复（日间关闭立即恢复，夜间底线不解除）', () => {
  it('关闭自定义后 02:00 的 LA-2/LA-3 仍只落库；13:30 的自定义时段关闭后立即触达', async () => {
    await setProfile('13:00', '14:00')

    // 夜间底线：关闭自定义也照常静默
    await setProfile('07:00', '07:00')
    for (const level of ['LA-2', 'LA-3'] as const) {
      const res = await dispatchNotification(db, input({ level, type: `closed-${level}`, at: at(2) }))
      expect(res.dispatch.decision.deliver).toBe(false)
      expect(res.dispatch.decision.suppressReason).toBe('silent')
      expect(res.dispatch.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
      expect(res.quota.quiet).toMatchObject({ enabled: false, active: true })
      expect(res.quota.window).toBe('quiet')
    }

    // 日间自定义：关闭前后同一请求从静默变为立即触达
    await setProfile('13:00', '14:00')
    const quiet = await dispatchNotification(db, input({ type: 'recover-day', at: at(13, 30) }))
    expect(quiet.dispatch.decision.suppressReason).toBe('silent')
    expect(await rows()).toHaveLength(3)

    await setProfile('07:00', '07:00')
    const resumed = await dispatchNotification(db, input({ type: 'recover-day', at: at(13, 30) }))
    expect(resumed.dispatch.decision.deliver).toBe(true)
    expect(resumed.dispatch.decision.window).toBe('daytime')
    expect(resumed.quota.quiet).toMatchObject({ enabled: false, active: false, source: 'profile' })
    expect(resumed.quota.quiet.nextResumeAt).toBeNull()
    expect(resumed.dispatch.record).toMatchObject({ action: 'inserted', decision: 'delivered' })

    // 重新打开日间自定义：同一时刻恢复静默
    await setProfile('13:00', '14:00')
    const back = await dispatchNotification(db, input({ type: 'recover-day-back', at: at(13, 30) }))
    expect(back.dispatch.decision.suppressReason).toBe('silent')
    expect(back.quota.quiet).toMatchObject({ enabled: true, active: true })
  })
})

describe('BE-08 配额超限降级（复用 RE-03）', () => {
  it('非安全类每日 ≤2：第 3 条 budget 且不落库；LA-4 独立配额仍可触达', async () => {
    const first = await dispatchNotification(db, input({ type: 'q-1' }))
    const second = await dispatchNotification(db, input({ type: 'q-2' }))
    expect(first.dispatch.decision.deliver).toBe(true)
    expect(second.dispatch.decision.deliver).toBe(true)
    expect(second.quota.remaining).toBe(0)

    const third = await dispatchNotification(db, input({ type: 'q-3' }))
    expect(third.dispatch.decision.suppressReason).toBe('budget')
    expect(third.dispatch.record.action).toBe('skipped')
    expect(third.quota.remaining).toBe(0)
    expect(third.quota.counts.deliveredToday).toBe(2)

    const urgent = await dispatchNotification(
      db,
      input({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(11) }),
    )
    expect(urgent.dispatch.decision.deliver).toBe(true)
    expect(urgent.quota.urgentRemaining).toBe(0)
    expect(urgent.quota.remaining).toBe(0)
  })

  it('low 档显式覆盖：非安全类上限 1，第二条 budget；配额快照与判定同档位', async () => {
    const first = await dispatchNotification(db, input({ type: 'low-1', intensity: 'low', level: 'LA-3' }))
    expect(first.dispatch.decision.deliver).toBe(true)
    expect(first.quota.policy.intensity).toBe('low')
    expect(first.quota.remaining).toBe(0)

    const second = await dispatchNotification(db, input({ type: 'low-2', intensity: 'low', level: 'LA-3' }))
    expect(second.dispatch.decision.suppressReason).toBe('budget')
  })
})

describe('BE-08 跨设备一致性（服务端数据库口径）', () => {
  it('两台设备并发同键：只落 1 行、1 个槽位，设备标识只回显不落库', async () => {
    const req = input({ type: 'same-key', at: at(10) })
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        dispatchNotification(db, { ...req, deviceId: i % 2 === 0 ? 'dev-a' : 'dev-b' }),
      ),
    )
    expect(results.filter((r) => r.dispatch.record.action === 'inserted')).toHaveLength(1)
    expect(results.filter((r) => r.dispatch.record.duplicate)).toHaveLength(9)
    expect(await rows()).toHaveLength(1)
    expect(await db.select().from(reminderQuotaSlots)).toHaveLength(1)
    expect(results[0]?.device).toEqual({ id: 'dev-a', persisted: false })
    expect(results[1]?.device).toEqual({ id: 'dev-b', persisted: false })
  })

  it('两台设备并发不同键：非安全类只发 2 条，槽位 2 个；两设备读到同一份余量', async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, (_, i) =>
        dispatchNotification(db, {
          ...input({ type: `cross-${i}`, at: at(10) }),
          deviceId: i % 2 === 0 ? 'dev-a' : 'dev-b',
        }),
      ),
    )
    expect(results.filter((r) => r.dispatch.decision.deliver)).toHaveLength(2)
    expect(results.filter((r) => r.dispatch.decision.suppressReason === 'budget')).toHaveLength(2)

    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots).toHaveLength(2)
    expect(slots.map((s) => s.slotNo).sort()).toEqual([1, 2])

    const a = await loadNotificationQuotaState(db, { userId: USER, type: 'cross-0', at: at(11) })
    const b = await loadNotificationQuotaState(db, { userId: USER, type: 'cross-1', at: at(11) })
    expect(a.counts).toEqual(b.counts)
    expect(a.remaining).toBe(b.remaining)
    expect(a.remaining).toBe(0)
    expect(a.consistency.scope).toBe('server_db')
  })

  it('未传设备标识：回显 null，不写 0 或空串', async () => {
    const res = await dispatchNotification(db, input({ type: 'no-device' }))
    expect(res.device).toEqual({ id: null, persisted: false })
    const quietDevice = await dispatchNotification(db, input({ type: 'blank-device', deviceId: '   ' }))
    expect(quietDevice.device.id).toBeNull()
  })
})

describe('BE-08 自定义窗口内夜间 LA-4 仍受白名单约束', () => {
  it('22:00–06:00：22:30 急性可穿透；22:45 AR-21 只落库；次日 06:30 按日间处理', async () => {
    await setProfile('22:00', '06:00')

    const acute = await dispatchNotification(
      db,
      input({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(22, 30) }),
    )
    expect(acute.dispatch.decision.deliver).toBe(true)
    expect(acute.dispatch.decision.window).toBe('quiet')
    expect(acute.dispatch.decision.penetration).toMatchObject({ penetrate: true, raiseSecurityAlert: true })

    const param = await dispatchNotification(
      db,
      input({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(22, 45) }),
    )
    expect(param.dispatch.decision.deliver).toBe(false)
    expect(param.dispatch.decision.suppressReason).toBe('not_penetrable')
    expect(param.dispatch.record).toMatchObject({ action: 'inserted', decision: 'recorded' })

    const nextDay = await dispatchNotification(
      db,
      input({
        level: 'LA-4',
        type: 'param_request_day',
        reason: 'PARAM_REQUEST',
        at: at(7, 30, 13),
        nightDate: '2026-03-12',
      }),
    )
    expect(nextDay.dispatch.decision.window).toBe('daytime')
    expect(nextDay.dispatch.decision.deliver).toBe(true)
    expect(nextDay.dispatch.decision.penetration).toBeNull()
  })
})

describe('BE-08 缺失一律 null / 无真实推送', () => {
  it('非法时间：窗口/日期/计数/恢复时刻全为 null，判定为 missing 且不落库', async () => {
    const res = await dispatchNotification(db, input({ at: new Date(Number.NaN) }))
    expect(res.dispatch.decision.suppressReason).toBe('missing')
    expect(res.dispatch.record).toMatchObject({ action: 'skipped', decision: null })
    expect(res.quota.localDate).toBeNull()
    expect(res.quota.window).toBeNull()
    expect(res.quota.remaining).toBeNull()
    expect(res.quota.urgentRemaining).toBeNull()
    expect(res.quota.quiet.active).toBeNull()
    expect(res.quota.quiet.nextResumeAt).toBeNull()
    expect(res.quota.counts).toEqual({ deliveredToday: null, urgentToday: null, sameTypeToday: null })
  })

  it('无真实推送通道：push 恒为 not_configured，实际推送标记 false', async () => {
    const res = await dispatchNotification(db, input({ type: 'push-honesty' }))
    expect(res.dispatch.decision.channels).toEqual(['in_app', 'push'])
    expect(res.quota.push).toMatchObject({ available: false, transport: 'not_configured' })
    expect(res.delivery).toEqual({ inApp: true, push: 'not_configured', actuallyPushed: false })
  })
})
