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
import { reminderDispatchRecords } from '@/lib/db/schema'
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

  it('静默窗口内 LA-4 可穿透，且只走站内 + 推送', async () => {
    const res = await dispatchReminder(db, input({ level: 'LA-4', type: 'acute', at: at(2) }))
    expect(res.decision.deliver).toBe(true)
    expect(res.decision.channels).toEqual(['in_app', 'push'])
    expect(res.record).toMatchObject({ action: 'inserted', decision: 'delivered' })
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
