/**
 * RE-03 · 提醒强度与频控落库（M2-3；FR-MON-08/09、§7.4）。
 *
 * 走真实 PGlite + 真实迁移，锁定：
 * - 夜间静默窗口 23:30–07:00 只落库（decision=recorded、不占日预算、不触达）；
 * - 重复请求幂等、并发同键只落 1 行（唯一索引兜底），不重复计数；
 * - 非安全类每日上限与 LA-4 每日 ≤1 生效，抑制时不落库；
 * - 计数窗口是本地日 [00:00, 次日 00:00)，跨零点归零；窗口与去重键缺失一律 null。
 *
 * 不改阈值数值、不改 decideDelivery 语义、不改 AR-09 夜间不穿透与血氧 88 / 12 去重。
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createDb, type Db } from '@/lib/db/client'
import { reminderDispatchRecords, reminderQuotaSlots } from '@/lib/db/schema'
import {
  dispatchReminder,
  loadLastDeliveredAt,
  loadReminderCounts,
  loadReminderQuotaState,
  type DispatchReminderInput,
} from '@/lib/monitor/reminder-dispatch-store'

const USER = 'u-re03'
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
})

afterAll(async () => {
  await close()
})

function at(h: number, m = 0, day = 12): Date {
  return new Date(2026, 2, day, h, m, 0, 0)
}

function input(over: Partial<DispatchReminderInput> = {}): DispatchReminderInput {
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

async function rows() {
  return db.select().from(reminderDispatchRecords)
}

describe('RE-03 夜间只落库（23:30–07:00）', () => {
  it('静默窗口内 LA-3 只落库：不触达、不占日预算、渠道为空', async () => {
    const res = await dispatchReminder(db, input({ level: 'LA-3', at: at(2) }))
    expect(res.decision.deliver).toBe(false)
    expect(res.decision.recordOnly).toBe(true)
    expect(res.decision.suppressReason).toBe('silent')
    expect(res.decision.window).toBe('quiet')
    expect(res.decision.channels).toEqual([])
    expect(res.record).toMatchObject({ action: 'inserted', recorded: true, decision: 'recorded' })

    const stored = await rows()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ decision: 'recorded', window: 'quiet', alertLevel: 'LA-3' })
    expect(stored[0]?.channels).toEqual([])

    // 夜间只落库不计入当日预算
    const counts = await loadReminderCounts(db, { userId: USER, type: 'leak_nights', at: at(2) })
    expect(counts).toEqual({ deliveredToday: 0, urgentToday: 0, sameTypeToday: 0 })
  })

  it('同一天 23:29（日间）与 23:30（静默）是不同窗口：夜间的行不阻挡日间的行', async () => {
    const day = await dispatchReminder(db, input({ at: at(23, 29) }))
    expect(day.decision.deliver).toBe(true)
    expect(day.record.decision).toBe('delivered')

    const quiet = await dispatchReminder(db, input({ at: at(23, 30) }))
    expect(quiet.decision.suppressReason).toBe('silent')
    expect(quiet.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
    expect(quiet.decision.dedupeKey).not.toBe(day.decision.dedupeKey)
    expect(await rows()).toHaveLength(2)
  })

  it('静默窗口内 LA-4 命中白名单可穿透，只走站内 + 推送', async () => {
    const res = await dispatchReminder(
      db,
      input({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(2) }),
    )
    expect(res.decision.deliver).toBe(true)
    expect(res.decision.channels).toEqual(['in_app', 'push'])
    expect(res.decision.penetration).toMatchObject({ penetrate: true, raiseSecurityAlert: true })
    expect(res.record).toMatchObject({ action: 'inserted', decision: 'delivered' })
  })

  it('夜间 LA-4 未命中白名单（AR-21 调参数）：只落库，不进 delivered 配额', async () => {
    const res = await dispatchReminder(
      db,
      input({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(2) }),
    )
    expect(res.decision.deliver).toBe(false)
    expect(res.decision.suppressReason).toBe('not_penetrable')
    expect(res.record).toMatchObject({ action: 'inserted', decision: 'recorded' })
    const counts = await loadReminderCounts(db, { userId: USER, type: 'param_request', at: at(2) })
    expect(counts).toEqual({ deliveredToday: 0, urgentToday: 0, sameTypeToday: 0 })
  })
})

describe('RE-03 频控上限', () => {
  it('非安全类每日 ≤2：第 3 条抑制且不落库', async () => {
    expect((await dispatchReminder(db, input({ type: 'leak_nights' }))).decision.deliver).toBe(true)
    expect((await dispatchReminder(db, input({ type: 'usage_short' }))).decision.deliver).toBe(true)

    const third = await dispatchReminder(db, input({ type: 'care_nudge' }))
    expect(third.decision.deliver).toBe(false)
    expect(third.decision.suppressReason).toBe('budget')
    expect(third.record.action).toBe('skipped')

    expect(await rows()).toHaveLength(2)
    const counts = await loadReminderCounts(db, { userId: USER, type: 'care_nudge', at: at(11) })
    expect(counts.deliveredToday).toBe(2)
  })

  it('low 档非安全类每日上限 1', async () => {
    const first = await dispatchReminder(db, input({ level: 'LA-3', frequency: 'low' }))
    expect(first.decision.deliver).toBe(true)
    const second = await dispatchReminder(db, input({ type: 'usage_short', frequency: 'low' }))
    expect(second.decision.suppressReason).toBe('budget')
  })

  it('LA-4 每日 ≤1：第二条按 urgent_cap 抑制，且不占非安全类预算', async () => {
    const first = await dispatchReminder(db, input({ level: 'LA-4', type: 'acute' }))
    expect(first.decision.deliver).toBe(true)
    const second = await dispatchReminder(db, input({ level: 'LA-4', type: 'device_no_airflow' }))
    expect(second.decision.suppressReason).toBe('urgent_cap')
    expect(second.record.action).toBe('skipped')
    expect(await rows()).toHaveLength(1)

    const counts = await loadReminderCounts(db, { userId: USER, type: 'leak_nights', at: at(12) })
    expect(counts.urgentToday).toBe(1)
    expect(counts.deliveredToday).toBe(0)
  })

  it('计数跨日归零：次日日间同一类型可再次触达（冷却按类型另算）', async () => {
    await dispatchReminder(db, input({ at: at(10, 0, 12) }))
    const nextDay = await dispatchReminder(db, input({ type: 'usage_short', at: at(8, 5, 13) }))
    expect(nextDay.decision.deliver).toBe(true)
    const counts = await loadReminderCounts(db, { userId: USER, type: 'usage_short', at: at(8, 5, 13) })
    expect(counts.deliveredToday).toBe(1)
  })
})

describe('RE-03 重复请求幂等与并发同键', () => {
  it('同一请求重复 3 次：只落 1 行，不重复计数，第 2 次起标 duplicate', async () => {
    const req = input()
    const first = await dispatchReminder(db, req)
    expect(first.record).toMatchObject({ action: 'inserted', duplicate: false, recorded: true })

    for (let i = 0; i < 2; i += 1) {
      const again = await dispatchReminder(db, req)
      expect(again.decision.deliver).toBe(false)
      expect(again.decision.suppressReason).toBe('merge')
      expect(again.record.duplicate).toBe(true)
      expect(again.record.recorded).toBe(false)
    }
    expect(await rows()).toHaveLength(1)

    const counts = await loadReminderCounts(db, { userId: USER, type: 'leak_nights', at: at(11) })
    expect(counts.deliveredToday).toBe(1)
  })

  it('夜间只落库的记录重放：仍按静默收敛，不新增行、不改口径', async () => {
    const req = input({ level: 'LA-3', at: at(2) })
    await dispatchReminder(db, req)
    const again = await dispatchReminder(db, req)
    expect(again.decision.suppressReason).toBe('silent')
    expect(again.record).toMatchObject({ action: 'duplicate', duplicate: true, decision: 'recorded' })
    expect(await rows()).toHaveLength(1)
  })

  it('10 并发同键：全部成功，只落 1 行，只有 1 次真正触达', async () => {
    const req = input()
    const results = await Promise.all(Array.from({ length: 10 }, () => dispatchReminder(db, req)))
    expect(results).toHaveLength(10)
    expect(results.filter((r) => r.record.action === 'inserted')).toHaveLength(1)
    expect(results.filter((r) => r.record.duplicate)).toHaveLength(9)
    expect(await rows()).toHaveLength(1)
    // 同键重放不得白占配额槽位（并发冲突分支会回滚本次抢占）
    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots).toHaveLength(1)
  })

  it('唯一索引兜底：绕过服务层直插同键被拒绝', async () => {
    await dispatchReminder(db, input())
    let blocked = false
    try {
      await db.execute(
        sql`insert into reminder_dispatch_records
              ("user_id","alert_type","alert_level","night_date","local_date","window","intensity","decision","dedupe_key","channels","rule_version","decided_at")
            values (${USER},'leak_nights','LA-2',${NIGHT},'2026-03-12','daytime','normal','delivered',${`${USER}|leak_nights|${NIGHT}|2026-03-12|daytime`},'[]'::jsonb,'v3',now())`,
      )
    } catch {
      blocked = true
    }
    expect(blocked).toBe(true)
  })
})

describe('RE-03 配额原子性（P1-2）', () => {
  it('5 个不同 type 并发（LA-2）：只落 2 条，其余 budget；槽位 2 个', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => dispatchReminder(db, input({ type: `t-${i}`, at: at(10) }))),
    )
    expect(results.filter((r) => r.decision.deliver)).toHaveLength(2)
    expect(results.filter((r) => r.decision.suppressReason === 'budget')).toHaveLength(3)
    expect(results.filter((r) => r.record.action === 'inserted')).toHaveLength(2)

    const delivered = (await rows()).filter((r) => r.decision === 'delivered')
    expect(delivered).toHaveLength(2)
    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots.filter((s) => s.slotKind === 'non_safety')).toHaveLength(2)
    expect(slots.map((s) => s.slotNo).sort()).toEqual([1, 2])
  })

  it('5 个不同 type 并发（LA-4）：只落 1 条，其余 urgent_cap；urgent 槽位 1 个', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        dispatchReminder(db, input({ level: 'LA-4', type: `u-${i}`, at: at(10) })),
      ),
    )
    expect(results.filter((r) => r.decision.deliver)).toHaveLength(1)
    expect(results.filter((r) => r.decision.suppressReason === 'urgent_cap')).toHaveLength(4)

    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots.filter((s) => s.slotKind === 'urgent')).toHaveLength(1)
    expect(slots[0]?.slotNo).toBe(1)
  })

  it('槽位唯一索引兜底：直接插入同一槽位被拒绝', async () => {
    await dispatchReminder(db, input({ type: 'slot-owner', at: at(10) }))
    let blocked = false
    try {
      await db.execute(
        sql`insert into reminder_quota_slots ("user_id","local_date","slot_kind","slot_no","claimed_at")
            values (${USER},'2026-03-12','non_safety',1,now())`,
      )
    } catch {
      blocked = true
    }
    expect(blocked).toBe(true)
  })

  it('泄漏的槽位不会被计入 delivered 计数（未落 delivered 行）', async () => {
    // 人为写入一个槽位但不写 delivered 行：计数只看 delivered 行，保持口径一致
    await db.execute(
      sql`insert into reminder_quota_slots ("user_id","local_date","slot_kind","slot_no","claimed_at")
          values (${USER},'2026-03-12','non_safety',1,now())`,
    )
    const counts = await loadReminderCounts(db, { userId: USER, type: 'leak_nights', at: at(10) })
    expect(counts.deliveredToday).toBe(0)

    // 首条仍会被槽位抢占拦下（1 已被占）→ 用 2 号槽位，最多 1 条，保证不超过 2
    const first = await dispatchReminder(db, input({ type: 'x-1', at: at(10) }))
    expect(first.decision.deliver).toBe(true)
    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots.map((s) => s.slotNo).sort()).toEqual([1, 2])
  })
})

describe('RE-03 缺失即沉默但留痕（P1-3）', () => {
  it('数据质量 C（缺失）：落 decision=missing，不触达、不计入 delivered 配额', async () => {
    const res = await dispatchReminder(db, input({ quality: 'C', type: 'dq_missing' }))
    expect(res.decision.deliver).toBe(false)
    expect(res.decision.recordOnly).toBe(true)
    expect(res.decision.suppressReason).toBe('missing')
    expect(res.record).toMatchObject({ action: 'inserted', recorded: true, decision: 'missing' })

    const stored = (await rows()).filter((r) => r.alertType === 'dq_missing')
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ decision: 'missing', channels: [] })
    expect(stored[0]?.dedupeKey).not.toBeNull()

    const counts = await loadReminderCounts(db, { userId: USER, type: 'dq_missing', at: at(10) })
    expect(counts).toEqual({ deliveredToday: 0, urgentToday: 0, sameTypeToday: 0 })
    // 不占配额：后续正常提醒仍可发满 2 条
    expect((await dispatchReminder(db, input({ type: 'ok-1' }))).decision.deliver).toBe(true)
  })

  it('missing 记录重放：仍按 missing 收敛，不重复落库', async () => {
    const req = input({ quality: 'D', type: 'dq_missing' })
    await dispatchReminder(db, req)
    const again = await dispatchReminder(db, req)
    expect(again.decision.suppressReason).toBe('missing')
    expect(again.record).toMatchObject({ action: 'duplicate', duplicate: true, decision: 'missing' })
    expect(await rows()).toHaveLength(1)
  })

  it('时间缺失（无去重键）：不落库，返回 skipped 且不猜日期', async () => {
    const res = await dispatchReminder(db, input({ at: new Date(Number.NaN) }))
    expect(res.decision.suppressReason).toBe('missing')
    expect(res.decision.localDate).toBeNull()
    expect(res.decision.dedupeKey).toBeNull()
    expect(res.record).toMatchObject({ action: 'skipped', decision: null })
    expect(await rows()).toHaveLength(0)
  })
})

describe('RE-03 强提醒延迟开关（P1）', () => {
  it('strongAlertEnabled=true：夜间穿透带 30 秒延迟；false / 省略为 0', async () => {
    const on = await dispatchReminder(
      db,
      input({
        level: 'LA-4',
        type: 'device_no_airflow',
        reason: 'DEVICE_NO_AIRFLOW',
        at: at(2),
        strongAlertEnabled: true,
      }),
    )
    expect(on.decision.deliver).toBe(true)
    expect(on.decision.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 30 })
    expect((await rows()).find((r) => r.alertType === 'device_no_airflow')?.decision).toBe('delivered')

    // 次日同一场景重放（另起一天避开当日 LA-4 上限），确认缺省与 false 都是 0 秒
    for (const [index, strongAlertEnabled] of [false, undefined].entries()) {
      const day = 13 + index
      const off = await dispatchReminder(
        db,
        input({
          level: 'LA-4',
          type: `device_no_airflow_${index}`,
          reason: 'DEVICE_NO_AIRFLOW',
          at: at(2, 0, day),
          strongAlertEnabled,
        }),
      )
      expect(off.decision.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 0 })
    }
  })

  it('强提醒开关不改变穿透结论：AR-21 开强提醒仍 not_penetrable', async () => {
    const res = await dispatchReminder(
      db,
      input({
        level: 'LA-4',
        type: 'param_request',
        reason: 'PARAM_REQUEST',
        at: at(2),
        strongAlertEnabled: true,
      }),
    )
    expect(res.decision.deliver).toBe(false)
    expect(res.decision.suppressReason).toBe('not_penetrable')
    expect(res.decision.penetration).toMatchObject({ penetrate: false, strongAlertDelaySeconds: 0 })
  })
})

describe('RE-03 抑制原因可追溯（P2-1）', () => {
  it('夜间不穿透落库带 suppress_reason=not_penetrable，重放仍回 not_penetrable（不回落 silent）', async () => {
    const req = input({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(2) })
    await dispatchReminder(db, req)
    const stored = (await rows())[0]
    expect(stored).toMatchObject({ decision: 'recorded', suppressReason: 'not_penetrable' })

    const again = await dispatchReminder(db, req)
    expect(again.decision.suppressReason).toBe('not_penetrable')
    expect(again.record.duplicate).toBe(true)
  })

  it('夜间静默落库带 suppress_reason=silent；已触达行重放回 merge', async () => {
    const quiet = input({ level: 'LA-3', type: 'spo2_night', at: at(2) })
    await dispatchReminder(db, quiet)
    expect((await rows())[0]).toMatchObject({ decision: 'recorded', suppressReason: 'silent' })

    await dispatchReminder(db, input())
    const replay = await dispatchReminder(db, input())
    expect(replay.decision.suppressReason).toBe('merge')
  })

  it('missing 行 suppress_reason=missing；delivered 行为 null', async () => {
    await dispatchReminder(db, input({ quality: 'D', type: 'dq_missing' }))
    await dispatchReminder(db, input({ type: 'ok' }))
    const stored = await rows()
    expect(stored.find((r) => r.decision === 'missing')?.suppressReason).toBe('missing')
    expect(stored.find((r) => r.decision === 'delivered')?.suppressReason).toBeNull()
  })
})

describe('RE-03 missing 不永久占键（P2-2）', () => {
  it('同一键先 missing、后质量恢复为 A：升级为 delivered，只留 1 行并占 1 个槽位', async () => {
    const first = await dispatchReminder(db, input({ quality: 'C', type: 'dq_missing' }))
    expect(first.record).toMatchObject({ action: 'inserted', decision: 'missing' })
    expect(await rows()).toHaveLength(1)

    const upgraded = await dispatchReminder(db, input({ quality: 'A', type: 'dq_missing' }))
    expect(upgraded.decision.deliver).toBe(true)
    expect(upgraded.record).toMatchObject({ action: 'inserted', decision: 'delivered' })

    const stored = await rows()
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ decision: 'delivered', suppressReason: null })
    const slots = await db.select().from(reminderQuotaSlots)
    expect(slots).toHaveLength(1)
    const counts = await loadReminderCounts(db, { userId: USER, type: 'dq_missing', at: at(10) })
    expect(counts.deliveredToday).toBe(1)

    // 升级后再重放：收敛为 merge，不重复触达
    const replay = await dispatchReminder(db, input({ quality: 'A', type: 'dq_missing' }))
    expect(replay.record.duplicate).toBe(true)
    expect(replay.decision.suppressReason).toBe('merge')
    expect(await rows()).toHaveLength(1)
  })

  it('已 delivered 的键再遇缺失：保持 delivered，不降级、不新增行', async () => {
    await dispatchReminder(db, input({ type: 'dq_missing' }))
    const degraded = await dispatchReminder(db, input({ quality: 'C', type: 'dq_missing' }))
    expect(degraded.record.duplicate).toBe(true)
    expect(degraded.record.decision).toBe('delivered')
    expect(await rows()).toHaveLength(1)
  })
})

describe('RE-03 urgent_cap 与穿透结论一致（P2-3）', () => {
  it('槽位被占导致 urgent_cap 时，穿透结论同步为 penetrate=false / daily_cap', async () => {
    // 人为占满 LA-4 槽位，但计数仍为 0（计数只认 delivered 行）
    await db.execute(
      sql`insert into reminder_quota_slots ("user_id","local_date","slot_kind","slot_no","claimed_at")
          values (${USER},'2026-03-12','urgent',1,now())`,
    )
    const res = await dispatchReminder(
      db,
      input({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(2) }),
    )
    expect(res.decision.suppressReason).toBe('urgent_cap')
    expect(res.decision.penetration).toMatchObject({
      penetrate: false,
      suppressedReason: 'daily_cap',
      allowedForms: [],
      strongAlertDelaySeconds: 0,
    })
    expect(res.decision.channels).toEqual([])
    expect((await rows()).filter((r) => r.decision === 'delivered')).toHaveLength(0)
  })
})

describe('RE-03 配额快照与缺失口径', () => {
  it('配额快照：非安全类剩余随触达递减，LA-4 单独余量', async () => {
    await dispatchReminder(db, input())
    const state = await loadReminderQuotaState(db, { userId: USER, type: 'leak_nights', at: at(11) })
    expect(state.policy.dailyCap).toBe(2)
    expect(state.counts.deliveredToday).toBe(1)
    expect(state.remaining).toBe(1)
    expect(state.urgentRemaining).toBe(1)
    expect(state.localDate).toBe('2026-03-12')
    expect(state.window).toBe('daytime')
    expect(state.lastDeliveredAt).not.toBeNull()
  })

  it('未知时间：计数与窗口为 null，不返回 0', async () => {
    const counts = await loadReminderCounts(db, { userId: USER, at: new Date(Number.NaN) })
    expect(counts).toEqual({ deliveredToday: null, urgentToday: null, sameTypeToday: null })
    const state = await loadReminderQuotaState(db, {
      userId: USER,
      type: 'leak_nights',
      at: new Date(Number.NaN),
    })
    expect(state.localDate).toBeNull()
    expect(state.window).toBeNull()
    expect(state.remaining).toBeNull()
    expect(state.urgentRemaining).toBeNull()
  })

  it('同类冷却：48h 内同类型不再触达；不同用户互不影响', async () => {
    await dispatchReminder(db, input({ at: at(10, 0, 12) }))
    const cooled = await dispatchReminder(db, input({ at: at(10, 0, 13) }))
    expect(cooled.decision.suppressReason).toBe('cooldown')
    expect(cooled.record.action).toBe('skipped')

    const otherUser = await dispatchReminder(db, input({ userId: 'u-other', at: at(10, 0, 13) }))
    expect(otherUser.decision.deliver).toBe(true)
    expect(await loadLastDeliveredAt(db, { userId: 'u-other', type: 'leak_nights' })).not.toBeNull()
  })
})
