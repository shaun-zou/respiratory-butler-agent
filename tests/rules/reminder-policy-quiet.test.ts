/**
 * BE-08 · 有效静默窗口 = 固定夜间 23:30–07:00 ∪ 自定义窗口（M2-3；2026-12-21 用户裁决）。
 *
 * 锁定：
 * - 自定义只能「加严」：关闭自定义（07:00–07:00）或设置 01:00–05:00，都不缩小夜间区间；
 * - 边界左闭右开，23:29 / 23:30 / 06:59 / 07:00 与跨零点都要成立；
 * - 日间自定义窗口（如 13:00–14:00）同样生效，关闭后立即恢复触达；
 * - LA-4 仍只走既有穿透白名单：自定义窗口内 AR-21 不穿透、急性/自伤/无气流可穿透；
 * - 日间 LA-4 被每日上限拦下时也要给出 penetration（daily_cap），不给 null 造成误读；
 * - 缺失（时间/键）一律 null，不补 0。
 *
 * 不改阈值数值、不改 guard/ 判定、不改 AR-09 夜间不穿透与血氧 88 / 12 去重。
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUIET_WINDOW,
  NIGHT_QUIET_WINDOW,
  decideReminder,
  isQuietAt,
  nextQuietResumeAt,
  quietWindowEnabled,
  reminderDedupeKey,
  reminderWindowOf,
  resolveQuietWindow,
  resolveReminderPolicy,
  type ReminderCandidateInput,
  type ReminderContext,
  type ReminderCounts,
} from '@/lib/rules/reminder-policy'

const USER = 'u-be08'

function at(h: number, m = 0, day = 12): Date {
  return new Date(2026, 2, day, h, m, 0, 0)
}

function counts(over: Partial<ReminderCounts> = {}): ReminderCounts {
  return { deliveredToday: 0, urgentToday: 0, sameTypeToday: 0, ...over }
}

function cand(over: Partial<ReminderCandidateInput> = {}): ReminderCandidateInput {
  return {
    userId: USER,
    level: 'LA-2',
    type: 'leak_nights',
    reason: null,
    nightDate: '2026-03-11',
    at: at(10),
    quality: 'A',
    ...over,
  }
}

function ctx(over: Partial<ReminderContext> = {}): ReminderContext {
  return { counts: counts(), policy: defaultPolicy(), ...over }
}

function defaultPolicy() {
  return resolveReminderPolicy('normal', undefined, null)
}

function policyFor(quietStart: string, quietEnd: string) {
  return resolveReminderPolicy('normal', undefined, resolveQuietWindow({ quietStart, quietEnd }))
}

describe('BE-08 自定义免打扰解析与来源', () => {
  it('固定夜间底线 23:30–07:00；缺省自定义窗口与它相同，来源 default', () => {
    expect(NIGHT_QUIET_WINDOW).toEqual({ start: '23:30', end: '07:00' })
    expect(DEFAULT_QUIET_WINDOW).toEqual(NIGHT_QUIET_WINDOW)
    const resolved = resolveQuietWindow(null)
    expect(resolved).toEqual({ window: { start: '23:30', end: '07:00' }, source: 'default', enabled: true })
  })

  it('非法或缺字段回退缺省，不猜用户意图', () => {
    for (const bad of [
      undefined,
      {},
      { quietStart: '25:00', quietEnd: '07:00' },
      { quietStart: '23:30' },
      { quietStart: '', quietEnd: '' },
      { quietStart: 2330, quietEnd: 700 },
    ]) {
      const resolved = resolveQuietWindow(bad as { quietStart?: unknown; quietEnd?: unknown })
      expect(resolved.source).toBe('default')
      expect(resolved.window).toEqual({ start: '23:30', end: '07:00' })
    }
  })

  it('用户自定义窗口：来源 profile，跨零点仍生效', () => {
    const resolved = resolveQuietWindow({ quietStart: '22:30', quietEnd: '06:30' })
    expect(resolved).toEqual({ window: { start: '22:30', end: '06:30' }, source: 'profile', enabled: true })
  })

  it('起止相同 = 关闭自定义时段（零长度），但夜间底线仍生效', () => {
    const resolved = resolveQuietWindow({ quietStart: '07:00', quietEnd: '07:00' })
    expect(resolved).toEqual({ window: { start: '07:00', end: '07:00' }, source: 'profile', enabled: false })
    expect(quietWindowEnabled(resolved.window)).toBe(false)
  })
})

describe('BE-08 有效静默边界（夜间 ∪ 自定义）', () => {
  it('缺省窗口边界：23:29 日间 / 23:30 静默 / 06:59 静默 / 07:00 日间', () => {
    expect(isQuietAt(at(23, 29))).toBe(false)
    expect(isQuietAt(at(23, 30))).toBe(true)
    expect(isQuietAt(at(6, 59))).toBe(true)
    expect(isQuietAt(at(7, 0))).toBe(false)
    expect(isQuietAt(null)).toBeNull()
  })

  it('自定义 01:00–05:00 是夜间子集：23:29 日间 / 23:30 静默 / 05:00 仍静默 / 06:59 静默 / 07:00 日间', () => {
    const quiet = { start: '01:00', end: '05:00' }
    expect(reminderWindowOf(at(23, 29), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(23, 30), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(2), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(5, 0), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(6, 59), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(7, 0), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(13), quiet)).toBe('daytime')
  })

  it('日间自定义 13:00–14:00 加严：12:59 日间 / 13:00 静默 / 13:59 静默 / 14:00 日间', () => {
    const quiet = { start: '13:00', end: '14:00' }
    expect(reminderWindowOf(at(12, 59), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(13, 0), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(13, 59), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(14, 0), quiet)).toBe('daytime')
    // 夜间仍按 23:30–07:00
    expect(reminderWindowOf(at(23, 29), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(23, 30), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(7, 0), quiet)).toBe('daytime')
  })

  it('跨零点自定义 22:30–06:30：并集为 22:30–07:00；22:29 日间 / 22:30 静默 / 06:59 静默 / 07:00 日间', () => {
    const quiet = { start: '22:30', end: '06:30' }
    expect(reminderWindowOf(at(22, 29), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(22, 30), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(6, 59), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(7, 0), quiet)).toBe('daytime')
  })

  it('关闭自定义 07:00–07:00：夜间底线仍静默，日间立即恢复', () => {
    const quiet = { start: '07:00', end: '07:00' }
    expect(isQuietAt(at(23, 29), quiet)).toBe(false)
    expect(isQuietAt(at(23, 30), quiet)).toBe(true)
    expect(isQuietAt(at(2), quiet)).toBe(true)
    expect(isQuietAt(at(6, 59), quiet)).toBe(true)
    expect(isQuietAt(at(7, 0), quiet)).toBe(false)
    expect(isQuietAt(at(10), quiet)).toBe(false)
  })

  it('恢复时刻按有效并集计算：夜间至少到 07:00；日间自定义到其结束时刻', () => {
    const disabled = { start: '07:00', end: '07:00' }
    expect(nextQuietResumeAt(at(2), disabled)?.getTime()).toBe(at(7, 0, 12).getTime())
    expect(nextQuietResumeAt(at(23, 45), disabled)?.getTime()).toBe(at(7, 0, 13).getTime())
    expect(nextQuietResumeAt(at(10), disabled)).toBeNull()

    const daytime = { start: '13:00', end: '14:00' }
    expect(nextQuietResumeAt(at(13, 30), daytime)?.getTime()).toBe(at(14, 0, 12).getTime())
    // 23:45 属夜间，恢复时刻是次日 07:00（不是 14:00）
    expect(nextQuietResumeAt(at(23, 45), daytime)?.getTime()).toBe(at(7, 0, 13).getTime())
  })

  it('非法时间一律 null，不返回 0 或日间', () => {
    expect(reminderWindowOf(new Date(Number.NaN))).toBeNull()
    expect(nextQuietResumeAt(new Date(Number.NaN))).toBeNull()
  })
})

describe('BE-08 有效窗口下的触达判定', () => {
  it('策略带出用户窗口 + 夜间底线：自定义只能加严', () => {
    const policy = policyFor('22:00', '06:00')
    expect(policy.quietWindow).toEqual({ start: '22:00', end: '06:00' })
    expect(policy.nightWindow).toEqual({ start: '23:30', end: '07:00' })
    expect(policy.quietSource).toBe('profile')
    expect(policy.quietEnabled).toBe(true)

    const defaulted = defaultPolicy()
    expect(defaulted.quietSource).toBe('default')
    expect(defaulted.quietWindow).toEqual({ start: '23:30', end: '07:00' })
    expect(defaulted.nightWindow).toEqual({ start: '23:30', end: '07:00' })
  })

  it('关闭自定义后 02:00 的 LA-2/LA-3 仍只落库；日间 10:00 立即恢复触达', () => {
    const policy = policyFor('07:00', '07:00')
    expect(policy.quietEnabled).toBe(false)
    for (const level of ['LA-2', 'LA-3'] as const) {
      const d = decideReminder(cand({ level, at: at(2) }), ctx({ policy }))
      expect(d.deliver).toBe(false)
      expect(d.recordOnly).toBe(true)
      expect(d.suppressReason).toBe('silent')
      expect(d.window).toBe('quiet')
      expect(d.channels).toEqual([])
    }
    const day = decideReminder(cand({ level: 'LA-2', at: at(10) }), ctx({ policy }))
    expect(day.deliver).toBe(true)
    expect(day.window).toBe('daytime')
  })

  it('自定义 01:00–05:00 时 23:45 的 LA-3 仍不触达（夜间底线不被缩短）', () => {
    const policy = policyFor('01:00', '05:00')
    const night = decideReminder(cand({ level: 'LA-3', at: at(23, 45) }), ctx({ policy }))
    expect(night.deliver).toBe(false)
    expect(night.suppressReason).toBe('silent')
    expect(night.window).toBe('quiet')

    const day = decideReminder(cand({ level: 'LA-3', at: at(7, 0) }), ctx({ policy }))
    expect(day.deliver).toBe(true)
    expect(day.window).toBe('daytime')
  })

  it('日间自定义 13:00–14:00：13:30 只落库，14:00 后可触达', () => {
    const policy = policyFor('13:00', '14:00')
    const quiet = decideReminder(cand({ level: 'LA-2', at: at(13, 30) }), ctx({ policy }))
    expect(quiet.suppressReason).toBe('silent')
    expect(quiet.window).toBe('quiet')
    const open = decideReminder(cand({ level: 'LA-2', at: at(15) }), ctx({ policy }))
    expect(open.deliver).toBe(true)
  })

  it('去重键随有效窗口变化：夜间与日间是不同键；关闭自定义不改变夜间键', () => {
    const narrow = { start: '01:00', end: '05:00' }
    const nightKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(23, 45), quiet: narrow })
    const dayKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(10), quiet: narrow })
    expect(nightKey).toBe(`${USER}|leak|2026-03-11|2026-03-12|quiet`)
    expect(dayKey).toBe(`${USER}|leak|2026-03-11|2026-03-12|daytime`)
    expect(nightKey).not.toBe(dayKey)

    const closed = { start: '07:00', end: '07:00' }
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(2), quiet: closed })).toBe(
      `${USER}|leak|2026-03-11|2026-03-12|quiet`,
    )
    // 不传窗口时与 RE-03 完全一致
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(2) })).toBe(
      `${USER}|leak|2026-03-11|2026-03-12|quiet`,
    )
  })

  it('自定义窗口内 LA-4 仍受穿透白名单约束：AR-21 不穿透、急性症状可穿透', () => {
    const policy = policyFor('22:00', '06:00')
    const param = decideReminder(
      cand({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(22, 30) }),
      ctx({ policy }),
    )
    expect(param.deliver).toBe(false)
    expect(param.suppressReason).toBe('not_penetrable')
    expect(param.penetration).toMatchObject({ penetrate: false, suppressedReason: 'not_penetrable' })

    const acute = decideReminder(
      cand({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(22, 30) }),
      ctx({ policy }),
    )
    expect(acute.deliver).toBe(true)
    expect(acute.penetration).toMatchObject({ penetrate: true, raiseSecurityAlert: true })
    expect(acute.channels).toEqual(['in_app', 'push'])
  })

  it('窗口外的日间 LA-4 不受白名单约束；但被日上限拦下时 penetration 不为 null', () => {
    const policy = policyFor('22:00', '06:00')
    const day = decideReminder(
      cand({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(7, 30) }),
      ctx({ policy }),
    )
    expect(day.window).toBe('daytime')
    expect(day.deliver).toBe(true)
    expect(day.penetration).toBeNull()

    const capped = decideReminder(
      cand({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(10) }),
      ctx({ policy, counts: counts({ urgentToday: 1 }) }),
    )
    expect(capped.suppressReason).toBe('urgent_cap')
    expect(capped.penetration).toMatchObject({
      penetrate: false,
      suppressedReason: 'daily_cap',
      allowedForms: [],
      strongAlertDelaySeconds: 0,
      raiseSecurityAlert: true,
    })
  })
})
