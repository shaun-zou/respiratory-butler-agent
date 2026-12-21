/**
 * BE-08 · 自定义免打扰窗口的规则层口径（M2-3；FR-MON-08/09、FR-PREP-08）。
 *
 * 锁定：
 * - `profile.reminder.quiet{Start,End}` 缺省/非法回落 23:30–07:00，来源可追溯；
 * - 起止相同视为关闭（零长度），关闭后立即恢复触达；窗口边界为左闭右开；
 * - 自定义窗口只改变「何时算静默」，LA-4 仍走同一份穿透白名单（不放宽、不另起一套）；
 * - 缺失（时间/键）一律 null，不补 0。
 *
 * 不改阈值数值、不改 guard/ 判定、不改 AR-09 夜间不穿透与血氧 88 / 12 去重。
 */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_QUIET_WINDOW,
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

describe('BE-08 免打扰窗口解析与来源', () => {
  it('缺省窗口与 night-window 同源：23:30–07:00，来源 default', () => {
    const resolved = resolveQuietWindow(null)
    expect(resolved).toEqual({ window: { start: '23:30', end: '07:00' }, source: 'default', enabled: true })
    expect(DEFAULT_QUIET_WINDOW).toEqual({ start: '23:30', end: '07:00' })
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

  it('起止相同 = 关闭免打扰（零长度），但保留用户取值用于回显', () => {
    const resolved = resolveQuietWindow({ quietStart: '07:00', quietEnd: '07:00' })
    expect(resolved).toEqual({ window: { start: '07:00', end: '07:00' }, source: 'profile', enabled: false })
    expect(quietWindowEnabled(resolved.window)).toBe(false)
  })
})

describe('BE-08 免打扰边界（左闭右开）', () => {
  it('缺省窗口边界：23:29 日间 / 23:30 静默 / 06:59 静默 / 07:00 日间', () => {
    expect(isQuietAt(at(23, 29))).toBe(false)
    expect(isQuietAt(at(23, 30))).toBe(true)
    expect(isQuietAt(at(6, 59))).toBe(true)
    expect(isQuietAt(at(7, 0))).toBe(false)
    expect(isQuietAt(null)).toBeNull()
  })

  it('自定义 01:00–05:00：00:59 日间 / 01:00 静默 / 04:59 静默 / 05:00 日间', () => {
    const quiet = { start: '01:00', end: '05:00' }
    expect(reminderWindowOf(at(0, 59), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(1, 0), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(4, 59), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(5, 0), quiet)).toBe('daytime')
  })

  it('自定义 22:30–06:30 跨零点：22:29 日间 / 22:30 静默 / 06:29 静默 / 06:30 日间', () => {
    const quiet = { start: '22:30', end: '06:30' }
    expect(reminderWindowOf(at(22, 29), quiet)).toBe('daytime')
    expect(reminderWindowOf(at(22, 30), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(6, 29), quiet)).toBe('quiet')
    expect(reminderWindowOf(at(6, 30), quiet)).toBe('daytime')
  })

  it('窗口恢复时刻：静默内给结束时刻，跨零点给次日；日间为 null', () => {
    const quiet = { start: '23:30', end: '07:00' }
    expect(nextQuietResumeAt(at(23, 45), quiet)?.getTime()).toBe(at(7, 0, 13).getTime())
    expect(nextQuietResumeAt(at(2), quiet)?.getTime()).toBe(at(7, 0, 12).getTime())
    expect(nextQuietResumeAt(at(10), quiet)).toBeNull()
    expect(nextQuietResumeAt(null, quiet)).toBeNull()
  })

  it('关闭窗口：任何时刻都不静默，恢复时刻为 null', () => {
    const quiet = { start: '07:00', end: '07:00' }
    expect(isQuietAt(at(2), quiet)).toBe(false)
    expect(reminderWindowOf(at(2), quiet)).toBe('daytime')
    expect(nextQuietResumeAt(at(2), quiet)).toBeNull()
  })

  it('非法时间一律 null，不返回 0 或日间', () => {
    expect(reminderWindowOf(new Date(Number.NaN))).toBeNull()
    expect(nextQuietResumeAt(new Date(Number.NaN))).toBeNull()
  })
})

describe('BE-08 自定义窗口下的触达判定', () => {
  it('策略带出窗口来源与开关：自定义窗口写入 policy', () => {
    const quiet = resolveQuietWindow({ quietStart: '22:00', quietEnd: '06:00' })
    const policy = resolveReminderPolicy('normal', undefined, quiet)
    expect(policy.quietWindow).toEqual({ start: '22:00', end: '06:00' })
    expect(policy.quietSource).toBe('profile')
    expect(policy.quietEnabled).toBe(true)

    const defaulted = resolveReminderPolicy('normal')
    expect(defaulted.quietSource).toBe('default')
    expect(defaulted.quietWindow).toEqual({ start: '23:30', end: '07:00' })
  })

  it('自定义窗口内 LA-1~LA-3 只落库；窗口外 23:45 属日间可触达（用户缩短免打扰）', () => {
    const quiet = resolveQuietWindow({ quietStart: '01:00', quietEnd: '05:00' })
    const policy = resolveReminderPolicy('normal', undefined, quiet)

    const night = decideReminder(cand({ level: 'LA-2', at: at(2) }), ctx({ policy }))
    expect(night.suppressReason).toBe('silent')
    expect(night.window).toBe('quiet')
    expect(night.channels).toEqual([])

    const early = decideReminder(cand({ level: 'LA-2', at: at(23, 45) }), ctx({ policy }))
    expect(early.deliver).toBe(true)
    expect(early.window).toBe('daytime')
  })

  it('关闭免打扰后立即恢复触达（02:00 也按日间判定）', () => {
    const quiet = resolveQuietWindow({ quietStart: '07:00', quietEnd: '07:00' })
    const policy = resolveReminderPolicy('normal', undefined, quiet)
    const d = decideReminder(cand({ level: 'LA-2', at: at(2) }), ctx({ policy }))
    expect(d.deliver).toBe(true)
    expect(d.window).toBe('daytime')
    expect(d.suppressReason).toBeNull()
  })

  it('去重键随窗口变化：自定义静默与日间是不同键，互不占用', () => {
    const quiet = { start: '01:00', end: '05:00' }
    const quietKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(2), quiet })
    const dayKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(10), quiet })
    expect(quietKey).toBe(`${USER}|leak|2026-03-11|2026-03-12|quiet`)
    expect(dayKey).toBe(`${USER}|leak|2026-03-11|2026-03-12|daytime`)
    expect(quietKey).not.toBe(dayKey)

    // 不传窗口时与 RE-03 完全一致
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(2) })).toBe(quietKey)
  })

  it('自定义窗口内 LA-4 仍受穿透白名单约束：AR-21 不穿透、急性症状可穿透', () => {
    const quiet = resolveQuietWindow({ quietStart: '22:00', quietEnd: '06:00' })
    const policy = resolveReminderPolicy('normal', undefined, quiet)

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

  it('自定义窗口外（06:30）LA-4 按日间处理，不受白名单约束', () => {
    const quiet = resolveQuietWindow({ quietStart: '22:00', quietEnd: '06:00' })
    const policy = resolveReminderPolicy('normal', undefined, quiet)
    const d = decideReminder(
      cand({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST', at: at(6, 30) }),
      ctx({ policy }),
    )
    expect(d.window).toBe('daytime')
    expect(d.deliver).toBe(true)
    expect(d.penetration).toBeNull()
  })
})
