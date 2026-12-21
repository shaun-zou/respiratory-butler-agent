/**
 * FE-03 提醒设置视图模型（M2-3；FR-MON-08/09、§7.4；AC-20a）。
 *
 * 覆盖 C-9（07:00–07:00 关闭态与「不足 5 小时」不再打架）与 C-3（无法表达全天静默），
 * 并锁定「关闭自定义不解除夜间底线」「缺失不写 0」的展示口径。
 * 阈值与判定不属于本用例，直接引用 BE-08 / RE-03 的实现。
 */

import { describe, expect, it } from 'vitest'
import {
  ALL_DAY_QUIET_NOTE,
  CUSTOM_QUIET_OFF,
  NIGHT_BASELINE_COPY,
  NIGHT_BASELINE_TITLE,
  draftFromQuota,
  effectiveSummary,
  formatCount,
  formatHours,
  intensityOptionCopy,
  quietPatchOf,
  reviewQuietDraft,
  unionQuietMinutes,
  type ReminderIntensityTierView,
  type ReminderQuotaView,
} from '@/lib/profile/reminder-settings'
import { NIGHT_QUIET_WINDOW, INTENSITY_TIERS, type ReminderIntensity } from '@/lib/rules/reminder-policy'

function tierView(key: ReminderIntensity): ReminderIntensityTierView {
  const tier = INTENSITY_TIERS[key]
  return {
    intensity: tier.intensity,
    label: tier.label,
    minLevel: tier.minLevel,
    cap: tier.cap,
    channels: [...tier.channels],
    nightChannels: [...tier.nightChannels],
  }
}

const OFF_DRAFT = {
  intensity: 'normal' as const,
  customEnabled: false,
  quietStart: NIGHT_QUIET_WINDOW.start,
  quietEnd: NIGHT_QUIET_WINDOW.end,
}

function draft(start: string, end: string) {
  return { ...OFF_DRAFT, customEnabled: true, quietStart: start, quietEnd: end }
}

function quota(over: Partial<ReminderQuotaView> = {}): ReminderQuotaView {
  return {
    at: '2026-12-21T17:00:00.000Z',
    policy: {
      intensity: 'normal',
      source: 'profile',
      dailyCap: 2,
      urgentDailyCap: 1,
      minLevel: 'LA-2',
      channels: ['in_app', 'push'],
      quietWindow: { start: '23:30', end: '07:00' },
      quietEnabled: true,
      quietSource: 'profile',
      nightWindow: { ...NIGHT_QUIET_WINDOW },
    },
    tiers: [tierView('low'), tierView('normal'), tierView('high')],
    defaultPolicy: {
      intensity: 'normal',
      source: 'default',
      dailyCap: 2,
      urgentDailyCap: 1,
      minLevel: 'LA-2',
      channels: ['in_app', 'push'],
      quietWindow: { ...NIGHT_QUIET_WINDOW },
      quietEnabled: true,
      quietSource: 'default',
      nightWindow: { ...NIGHT_QUIET_WINDOW },
    },
    quiet: {
      start: '23:30',
      end: '07:00',
      source: 'profile',
      enabled: true,
      night: { ...NIGHT_QUIET_WINDOW },
      active: false,
      nextResumeAt: null,
      label: '免打扰时段 23:30–07:00',
    },
    counts: { deliveredToday: null, urgentToday: null, sameTypeToday: null },
    remaining: null,
    urgentRemaining: null,
    push: { available: false, transport: 'not_configured', note: '未接入真实推送通道' },
    consistency: { scope: 'server_db', note: '以服务端数据库为准' },
    ...over,
  }
}

describe('FE-03 · 关闭自定义（C-9）', () => {
  const review = reviewQuietDraft(OFF_DRAFT)

  it('关闭态不计算 0 小时、不提示「不足 5 小时」', () => {
    expect(review.mode).toBe('off')
    expect(review.hours).toBeNull()
    expect(review.underFiveHours).toBe(false)
    expect(review.warnings).toHaveLength(0)
    expect(review.blockedReason).toBeNull()
    expect(`${review.headline}${review.detail}${review.warnings.join('')}`).not.toContain('不足 5 小时')
  })

  it('明确说明只关闭自定义时段，夜间底线仍在，不是「关闭全部静默」', () => {
    expect(review.headline).toContain('已关闭')
    expect(review.detail).toContain(NIGHT_QUIET_WINDOW.start)
    expect(review.detail).toContain(NIGHT_QUIET_WINDOW.end)
    expect(review.detail).toContain('不是「关闭全部静默」')
    expect(NIGHT_BASELINE_TITLE).toContain('不可关闭')
    expect(NIGHT_BASELINE_COPY).toContain('只记录')
    expect(NIGHT_BASELINE_COPY).toContain('不能缩短或关闭')
  })

  it('写入 profile 的关闭值是零长度 07:00–07:00，不写成其他区间', () => {
    expect(CUSTOM_QUIET_OFF).toEqual({ start: '07:00', end: '07:00' })
    expect(quietPatchOf(OFF_DRAFT)).toEqual({ quietStart: '07:00', quietEnd: '07:00' })
  })

  it('开启自定义时原样写入起止时间', () => {
    expect(quietPatchOf(draft('13:00', '14:00'))).toEqual({ quietStart: '13:00', quietEnd: '14:00' })
  })
})

describe('FE-03 · 自定义不足 5 小时（不阻止、不打架）', () => {
  it('4 小时自定义保留 PRD 提示，同时说明夜间仍静默、按合并计算', () => {
    const review = reviewQuietDraft(draft('13:00', '17:00'))
    expect(review.mode).toBe('custom')
    expect(review.hours).toBe(4)
    expect(review.underFiveHours).toBe(true)
    expect(review.blockedReason).toBeNull()
    expect(review.warnings.join('')).toContain('不足 5 小时')
    expect(review.warnings.join('')).toContain('不会缩短夜间')
    expect(review.warnings.join('')).toContain('合并')
    expect(review.detail).toContain('23:30–07:00 仍静默')
    // 日间 4 小时与夜间 7.5 小时不重叠
    expect(review.unionHours).toBe(11.5)
    expect(review.detail).toContain('11.5 小时')
  })

  it('自定义落在夜间区间内时，实际静默仍是夜间 7.5 小时', () => {
    const review = reviewQuietDraft(draft('01:00', '05:00'))
    expect(review.hours).toBe(4)
    expect(review.unionHours).toBe(7.5)
    expect(review.underFiveHours).toBe(true)
  })

  it('跨零点自定义 22:30–06:30 与夜间合并为 8.5 小时', () => {
    const review = reviewQuietDraft(draft('22:30', '06:30'))
    expect(review.hours).toBe(8)
    expect(review.unionHours).toBe(8.5)
    expect(review.underFiveHours).toBe(false)
  })

  it('夜间区间判定为并集（与 BE-08 isQuietAt 同源，仅展示）', () => {
    expect(unionQuietMinutes('23:30', '07:00')).toBe(450)
    expect(unionQuietMinutes('07:00', '07:00')).toBe(450)
    expect(unionQuietMinutes('13:00', '14:00')).toBe(510)
  })
})

describe('FE-03 · 起止相同与夜间重合', () => {
  it('开启自定义但起止相同：阻止保存并解释相同表示关闭', () => {
    const review = reviewQuietDraft(draft('07:00', '07:00'))
    expect(review.mode).toBe('invalid')
    expect(review.hours).toBeNull()
    expect(review.blockedReason).toContain('起止时间相同')
    expect(review.blockedReason).toContain('关闭自定义时段')
    expect(review.detail).toContain('不是全天静默')
  })

  it('与夜间底线相同：不额外加严、不提示不足 5 小时', () => {
    const review = reviewQuietDraft(draft('23:30', '07:00'))
    expect(review.mode).toBe('night-equal')
    expect(review.hours).toBe(7.5)
    expect(review.underFiveHours).toBe(false)
    expect(review.detail).toContain('不会额外加严')
  })

  it('非法时间不写 0，直接给出格式原因', () => {
    const review = reviewQuietDraft(draft('25:00', '07:00'))
    expect(review.mode).toBe('invalid')
    expect(review.hours).toBeNull()
    expect(review.blockedReason).toContain('HH:MM')
  })
})

describe('FE-03 · 全天静默与缺失值', () => {
  it('如实说明当前无法表达全天静默', () => {
    expect(ALL_DAY_QUIET_NOTE).toContain('不支持「全天静默」')
    expect(ALL_DAY_QUIET_NOTE).toContain('23:30–07:00')
    expect(reviewQuietDraft(OFF_DRAFT).allDaySupported).toBe(false)
  })

  it('缺失一律「暂无数据」，不写 0', () => {
    expect(formatCount(null)).toBe('暂无数据')
    expect(formatCount(0)).toBe('0 条')
    expect(formatHours(null)).toBe('暂无数据')
  })

  it('从接口快照生成草稿：关闭态把时间复位到夜间区间，便于重新开启', () => {
    const off = quota({
      quiet: {
        start: '07:00',
        end: '07:00',
        source: 'profile',
        enabled: false,
        night: { ...NIGHT_QUIET_WINDOW },
        active: false,
        nextResumeAt: null,
        label: '自定义免打扰未设置',
      },
    })
    const draftOff = draftFromQuota(off)
    expect(draftOff.customEnabled).toBe(false)
    expect(draftOff.quietStart).toBe(NIGHT_QUIET_WINDOW.start)
    expect(draftOff.quietEnd).toBe(NIGHT_QUIET_WINDOW.end)
  })

  it('强度选项与生效摘要的数值来自接口 tiers', () => {
    expect(intensityOptionCopy(tierView('low'))).toContain('每天最多 1 条')
    expect(intensityOptionCopy(tierView('normal'))).toContain('站内 + 推送')
    const summary = effectiveSummary(quota())
    expect(summary).toContain('强度 默认')
    expect(summary).toContain('每日最多 2 条')
    expect(summary).toContain('夜间 23:30–07:00 恒静默')
  })
})
