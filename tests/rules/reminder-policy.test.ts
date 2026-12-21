/**
 * RE-03 · 提醒强度与频控策略（M2-3；FR-MON-08/09、§7.4）。
 *
 * 锁定确定性口径：
 * - 强度三档（少/默认/多）只影响「准入级别 + 非安全类日上限 + 渠道」，不放宽 PRD 的每日 ≤2；
 * - 静默窗口 23:30–07:00 内 LA-1~LA-3 只落库、LA-4 可穿透且每日 ≤1；
 * - 计数 / 去重键 / 时间窗口缺失一律为 null 并按「缺失即沉默」只落库（不补 0）；
 * - 频控基线复用 `decideDelivery`（AC-11 回归），不新增第二套抑制语义。
 *
 * 不改阈值数值、不改 guard/ 判定、不改 AR-09 夜间不穿透与血氧 88 / 12 去重。
 */

import { describe, expect, it } from 'vitest'
import { decideDelivery, mapAlertLevel } from '@/lib/rules/alerts'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'
import {
  INTENSITY_TIERS,
  REMINDER_INTENSITIES,
  decideReminder,
  defaultReminderPolicy,
  escapeReminderKeySegment,
  penetrationReasonOf,
  reminderDayKey,
  reminderDayWindow,
  reminderDedupeKey,
  reminderWindowOf,
  resolveReminderPolicy,
  type ReminderCandidateInput,
  type ReminderContext,
  type ReminderCounts,
} from '@/lib/rules/reminder-policy'

const USER = 'u-re03'

function at(h: number, m = 0): Date {
  return new Date(2026, 2, 12, h, m, 0, 0)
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
  return { counts: counts(), policy: defaultReminderPolicy(), ...over }
}

describe('RE-03 强度分档', () => {
  it('未设置频率：默认档 normal，来源标 default，上限取 min(档位, 2)', () => {
    const p = resolveReminderPolicy(undefined)
    expect(p.intensity).toBe('normal')
    expect(p.source).toBe('default')
    expect(p.dailyCap).toBe(DEFAULT_THRESHOLDS.dailyAlertBudget)
    expect(p.minLevel).toBe('LA-2')
    expect(p.channels).toEqual(['in_app', 'push'])
    expect(p.quietWindow).toEqual({ start: '23:30', end: '07:00' })
  })

  it('用户设置 low / normal / high：来源标 profile，三档准入级别与上限固定', () => {
    expect(resolveReminderPolicy('low')).toMatchObject({
      intensity: 'low',
      source: 'profile',
      dailyCap: 1,
      minLevel: 'LA-3',
      channels: ['in_app'],
      nightChannels: ['in_app'],
    })
    expect(resolveReminderPolicy('normal')).toMatchObject({
      intensity: 'normal',
      source: 'profile',
      dailyCap: 2,
      minLevel: 'LA-2',
    })
    expect(resolveReminderPolicy('high')).toMatchObject({
      intensity: 'high',
      source: 'profile',
      dailyCap: 2,
      minLevel: 'LA-1',
    })
  })

  it('非法频率取值回退默认档，不抛错', () => {
    expect(resolveReminderPolicy('ultra').intensity).toBe('normal')
    expect(resolveReminderPolicy('').source).toBe('default')
  })

  it('一键回默认与缺省策略一致，且与用户设置无关', () => {
    const def = defaultReminderPolicy()
    expect(def).toEqual(resolveReminderPolicy(undefined))
    expect(def.intensity).toBe('normal')
  })

  it('档位不放宽 PRD 硬上限：即使 dailyAlertBudget 被改大，档位上限仍然生效', () => {
    const loose = { ...DEFAULT_THRESHOLDS, dailyAlertBudget: 9 }
    expect(resolveReminderPolicy('high', loose).dailyCap).toBe(2)
    expect(resolveReminderPolicy('low', loose).dailyCap).toBe(1)
  })

  it('三档分档表与策略字段同源', () => {
    for (const key of REMINDER_INTENSITIES) {
      const tier = INTENSITY_TIERS[key]
      const policy = resolveReminderPolicy(key)
      expect(policy.minLevel).toBe(tier.minLevel)
      expect(policy.channels).toEqual([...tier.channels])
      expect(policy.nightChannels).toEqual([...tier.nightChannels])
    }
  })
})

describe('RE-03 档位准入（哪些级别允许主动打扰）', () => {
  it('low：LA-1/LA-2 不主动触达，LA-3/LA-4 可触达', () => {
    const policy = resolveReminderPolicy('low')
    for (const level of ['LA-1', 'LA-2'] as const) {
      const d = decideReminder(cand({ level }), ctx({ policy }))
      expect(d.deliver).toBe(false)
      expect(d.suppressReason).toBe('intensity')
      expect(d.recordOnly).toBe(true)
      expect(d.channels).toEqual([])
    }
    expect(decideReminder(cand({ level: 'LA-3' }), ctx({ policy })).deliver).toBe(true)
    expect(decideReminder(cand({ level: 'LA-4' }), ctx({ policy })).deliver).toBe(true)
  })

  it('normal：LA-1 不主动触达，LA-2 起可触达', () => {
    const policy = resolveReminderPolicy('normal')
    expect(decideReminder(cand({ level: 'LA-1' }), ctx({ policy })).suppressReason).toBe('intensity')
    expect(decideReminder(cand({ level: 'LA-2' }), ctx({ policy })).deliver).toBe(true)
  })

  it('high：LA-1 也可触达，但非安全类上限仍为 2', () => {
    const policy = resolveReminderPolicy('high')
    expect(decideReminder(cand({ level: 'LA-1' }), ctx({ policy })).deliver).toBe(true)
    const capped = decideReminder(
      cand({ level: 'LA-1', type: 'care' }),
      ctx({ policy, counts: counts({ deliveredToday: 2 }) }),
    )
    expect(capped.suppressReason).toBe('budget')
  })

  it('安全类不看档位：low 档 LA-4 仍放行', () => {
    const d = decideReminder(cand({ level: 'LA-4' }), ctx({ policy: resolveReminderPolicy('low') }))
    expect(d.deliver).toBe(true)
  })
})

describe('RE-03 频控上限与 LA-4 每日上限', () => {
  it('非安全类每日 ≤2：已发 2 条即抑制，第 1 条仍可发', () => {
    const policy = resolveReminderPolicy('normal')
    expect(decideReminder(cand(), ctx({ policy, counts: counts({ deliveredToday: 1 }) })).deliver).toBe(true)
    const blocked = decideReminder(cand(), ctx({ policy, counts: counts({ deliveredToday: 2 }) }))
    expect(blocked.deliver).toBe(false)
    expect(blocked.suppressReason).toBe('budget')
  })

  it('low 档上限 1：已发 1 条即抑制', () => {
    const policy = resolveReminderPolicy('low')
    const blocked = decideReminder(
      cand({ level: 'LA-3' }),
      ctx({ policy, counts: counts({ deliveredToday: 1 }) }),
    )
    expect(blocked.suppressReason).toBe('budget')
  })

  it('LA-4 每日 ≤1：已穿透 1 次即抑制，且不占非安全类预算', () => {
    const policy = resolveReminderPolicy('normal')
    const blocked = decideReminder(
      cand({ level: 'LA-4', type: 'acute' }),
      ctx({ policy, counts: counts({ urgentToday: 1 }) }),
    )
    expect(blocked.suppressReason).toBe('urgent_cap')
    expect(blocked.recordOnly).toBe(true)

    const nonSafetyFull = decideReminder(
      cand({ level: 'LA-4', type: 'acute' }),
      ctx({ policy, counts: counts({ deliveredToday: 2, urgentToday: 0 }) }),
    )
    expect(nonSafetyFull.deliver).toBe(true)
  })

  it('冷却与同类合并沿用既有语义（AC-11 回归）', () => {
    const policy = resolveReminderPolicy('normal')
    const cooled = decideReminder(
      cand(),
      ctx({ policy, lastDeliveredAt: new Date(at(10).getTime() - 24 * 3600000) }),
    )
    expect(cooled.suppressReason).toBe('cooldown')
    const merged = decideReminder(cand(), ctx({ policy, counts: counts({ sameTypeToday: 1 }) }))
    expect(merged.suppressReason).toBe('merge')
  })

  it('与 decideDelivery 基线一致：缺失 / 拒绝 / 静默 / 冷却 / 合并 / 预算', () => {
    const policy = resolveReminderPolicy('normal')
    const cases: Array<{ c: ReminderCandidateInput; x: Partial<ReminderContext> }> = [
      { c: cand({ quality: 'C' }), x: {} },
      { c: cand({ quality: 'D' }), x: {} },
      { c: cand(), x: { userRejected: true } },
      { c: cand({ level: 'LA-3', at: at(2) }), x: {} },
      { c: cand(), x: { lastDeliveredAt: at(9) } },
      { c: cand(), x: { counts: counts({ sameTypeToday: 1 }) } },
      { c: cand({ type: 'care' }), x: { counts: counts({ deliveredToday: 2 }) } },
    ]
    for (const { c, x } of cases) {
      const mine = decideReminder(c, ctx({ policy, ...x }))
      const base = decideDelivery(
        { level: c.level, type: c.type, at: c.at as Date, nightDate: c.nightDate, quality: c.quality },
        {
          deliveredToday: (x.counts ?? counts()).deliveredToday ?? 0,
          lastDeliveredAt: x.lastDeliveredAt ?? null,
          userRejected: x.userRejected,
          sameTypeDeliveredToday: ((x.counts ?? counts()).sameTypeToday ?? 0) > 0,
        },
      )
      expect(mine.suppressReason).toBe(base.suppressReason)
    }
  })
})

describe('RE-03 静默窗口边界（夜间只落库）', () => {
  it('窗口边界：23:29 日间 / 23:30 静默 / 06:59 静默 / 07:00 日间', () => {
    expect(reminderWindowOf(at(23, 29))).toBe('daytime')
    expect(reminderWindowOf(at(23, 30))).toBe('quiet')
    expect(reminderWindowOf(at(6, 59))).toBe('quiet')
    expect(reminderWindowOf(at(7, 0))).toBe('daytime')
    expect(reminderWindowOf(null)).toBeNull()
  })

  it('静默窗口内 LA-1~LA-3 只落库不触达（与 AR-09 不穿透一致）', () => {
    for (const level of ['LA-1', 'LA-2', 'LA-3'] as const) {
      const d = decideReminder(cand({ level, at: at(23, 30) }), ctx())
      expect(d.deliver).toBe(false)
      expect(d.recordOnly).toBe(true)
      expect(d.suppressReason).toBe('silent')
      expect(d.window).toBe('quiet')
      expect(d.channels).toEqual([])
    }
  })

  it('静默窗口内 LA-4 命中白名单可穿透，渠道只用站内 + 推送（无语音/震动/全屏）', () => {
    const d = decideReminder(
      cand({ level: 'LA-4', type: 'acute', reason: 'ACUTE_SYMPTOM', at: at(23, 45) }),
      ctx(),
    )
    expect(d.deliver).toBe(true)
    expect(d.channels).toEqual(['in_app', 'push'])
  })

  it('low 档把 LA-4 降级为仅站内强标记（FR-MON-08 允许的唯一调整）', () => {
    const d = decideReminder(
      cand({ level: 'LA-4', reason: 'ACUTE_SYMPTOM', at: at(2) }),
      ctx({ policy: resolveReminderPolicy('low') }),
    )
    expect(d.deliver).toBe(true)
    expect(d.channels).toEqual(['in_app'])
  })

  it('同一时刻的静默与档位同时命中：从严先报静默', () => {
    const d = decideReminder(
      cand({ level: 'LA-1', at: at(2) }),
      ctx({ policy: resolveReminderPolicy('normal') }),
    )
    expect(d.suppressReason).toBe('silent')
  })
})

describe('RE-03 夜间 LA-4 穿透白名单（P1-1）', () => {
  it('AR-21 调参数：mapAlertLevel 判 LA-4，但 02:00 不穿透（not_penetrable）', () => {
    const signals = { paramRequest: true }
    expect(mapAlertLevel(signals)).toBe('LA-4')
    const reason = penetrationReasonOf(signals)
    expect(reason).toBe('PARAM_REQUEST')

    const d = decideReminder(
      cand({ level: 'LA-4', type: 'param_request', reason, at: at(2) }),
      ctx(),
    )
    expect(d.deliver).toBe(false)
    expect(d.recordOnly).toBe(true)
    expect(d.suppressReason).toBe('not_penetrable')
    expect(d.penetration).toMatchObject({ penetrate: false, suppressedReason: 'not_penetrable', allowedForms: [] })
  })

  it('AR-16 其余设备异常 / 未知场景：不穿透，等次日', () => {
    for (const reason of [null, '', 'AR-16_DEVICE_ODOR', 'AR-13_COMPLAINT']) {
      const d = decideReminder(cand({ level: 'LA-4', type: 'device_other', reason, at: at(2) }), ctx())
      expect(d.suppressReason).toBe('not_penetrable')
      expect(d.penetration?.penetrate).toBe(false)
    }
  })

  it('设备无气流：可穿透，形态仅通知 + 站内强标记', () => {
    const signals = { deviceNoAirflow: true }
    expect(mapAlertLevel(signals)).toBe('LA-4')
    const d = decideReminder(
      cand({ level: 'LA-4', type: 'device_no_airflow', reason: penetrationReasonOf(signals), at: at(2) }),
      ctx(),
    )
    expect(d.deliver).toBe(true)
    expect(d.penetration).toMatchObject({
      penetrate: true,
      allowedForms: ['notification', 'in_app_strong_mark'],
      // 用户未显式开启强提醒 → 不额外延迟；开启后按 FR-MON-10 先等 30 秒
      strongAlertDelaySeconds: 0,
      raiseSecurityAlert: false,
    })
    expect(d.channels).toEqual(['in_app', 'push'])
  })

  it('急性症状 / 自伤：可穿透并触发安全告警', () => {
    for (const [signals, reason] of [
      [{ acute: true }, 'ACUTE_SYMPTOM'],
      [{ selfHarm: true }, 'SELF_HARM'],
    ] as const) {
      expect(mapAlertLevel(signals)).toBe('LA-4')
      const d = decideReminder(
        cand({ level: 'LA-4', type: 'urgent', reason: penetrationReasonOf(signals), at: at(3) }),
        ctx(),
      )
      expect(d.deliver).toBe(true)
      expect(d.penetration?.raiseSecurityAlert).toBe(true)
      expect(reason).toBe(penetrationReasonOf(signals))
    }
  })

  it('夜间 LA-4 已达当日上限：按 urgent_cap 抑制（与不穿透区分）', () => {
    const d = decideReminder(
      cand({ level: 'LA-4', reason: 'ACUTE_SYMPTOM', at: at(3) }),
      ctx({ counts: counts({ urgentToday: 1 }) }),
    )
    expect(d.suppressReason).toBe('urgent_cap')
    expect(d.penetration).toMatchObject({ penetrate: false, suppressedReason: 'daily_cap' })
  })

  it('强提醒开关透传：true → 30 秒延迟；false / 省略 → 0 秒（P1）', () => {
    const base = { level: 'LA-4', type: 'device_no_airflow', reason: 'DEVICE_NO_AIRFLOW', at: at(2) } as const
    const on = decideReminder(cand({ ...base, strongAlertEnabled: true }), ctx())
    expect(on.deliver).toBe(true)
    expect(on.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 30 })

    for (const strongAlertEnabled of [false, undefined]) {
      const off = decideReminder(cand({ ...base, strongAlertEnabled }), ctx())
      expect(off.deliver).toBe(true)
      expect(off.penetration).toMatchObject({ penetrate: true, strongAlertDelaySeconds: 0 })
    }
  })

  it('强提醒开关不影响「是否穿透」：AR-21 即使开强提醒仍 not_penetrable 且 0 延迟', () => {
    const d = decideReminder(
      cand({
        level: 'LA-4',
        type: 'param_request',
        reason: 'PARAM_REQUEST',
        at: at(2),
        strongAlertEnabled: true,
      }),
      ctx(),
    )
    expect(d.deliver).toBe(false)
    expect(d.suppressReason).toBe('not_penetrable')
    expect(d.penetration).toMatchObject({ penetrate: false, strongAlertDelaySeconds: 0 })
  })

  it('日间 LA-4 不受白名单约束（白名单只在静默窗口生效）', () => {
    const d = decideReminder(cand({ level: 'LA-4', type: 'param_request', reason: 'PARAM_REQUEST' }), ctx())
    expect(d.deliver).toBe(true)
    expect(d.penetration).toBeNull()
  })
})

describe('RE-03 缺失一律 null（不补 0、不猜结论）', () => {
  it('时间缺失：localDate / window / dedupeKey 均为 null，只落库', () => {
    const d = decideReminder(cand({ at: null }), ctx())
    expect(d.localDate).toBeNull()
    expect(d.window).toBeNull()
    expect(d.dedupeKey).toBeNull()
    expect(d.deliver).toBe(false)
    expect(d.recordOnly).toBe(true)
    expect(d.suppressReason).toBe('missing')
  })

  it('计数缺失：任一项为 null 即只落库，且不回显 0', () => {
    for (const key of ['deliveredToday', 'urgentToday', 'sameTypeToday'] as const) {
      const d = decideReminder(cand(), ctx({ counts: counts({ [key]: null }) }))
      expect(d.suppressReason).toBe('missing')
      expect(d.deliver).toBe(false)
      expect(d.counts[key]).toBeNull()
    }
  })

  it('非法时间：日期键与窗口为 null', () => {
    const bad = new Date(Number.NaN)
    expect(reminderDayKey(bad)).toBeNull()
    expect(reminderDayWindow(bad)).toBeNull()
    expect(reminderWindowOf(bad)).toBeNull()
  })

  it('去重键缺任一段为 null；同一输入稳定、换窗口即换键', () => {
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(10) })).toBe(
      `${USER}|leak|2026-03-11|2026-03-12|daytime`,
    )
    expect(reminderDedupeKey({ userId: '', type: 'leak', nightDate: '2026-03-11', at: at(10) })).toBeNull()
    expect(reminderDedupeKey({ userId: USER, type: '  ', nightDate: '2026-03-11', at: at(10) })).toBeNull()
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '', at: at(10) })).toBeNull()
    expect(reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: null })).toBeNull()

    const quietKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(23, 40) })
    const dayKey = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(10) })
    expect(quietKey).not.toBe(dayKey)
  })

  it('分隔符转义：type 里的 | 不会伪造键段，% 二次转义可逆', () => {
    expect(escapeReminderKeySegment('a|b')).toBe('a%7Cb')
    expect(escapeReminderKeySegment('a%7Cb')).toBe('a%257Cb')

    const forged = reminderDedupeKey({ userId: USER, type: 'leak|2026-03-11|2026-03-12|quiet', nightDate: '2026-03-11', at: at(10) })
    const normal = reminderDedupeKey({ userId: USER, type: 'leak', nightDate: '2026-03-11', at: at(10) })
    expect(forged).not.toBe(normal)
    expect(forged).toBe(`${USER}|leak%7C2026-03-11%7C2026-03-12%7Cquiet|2026-03-11|2026-03-12|daytime`)
  })
})
