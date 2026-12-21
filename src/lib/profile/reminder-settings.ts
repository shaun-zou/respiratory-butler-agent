/**
 * FE-03 提醒设置页视图模型（M2-3；FR-MON-08/09、§7.4；AC-20a）。
 *
 * 本模块只做「展示与草稿校验」，不改任何判定口径：
 * - 强度三档、配额、静默窗口与恢复时刻全部来自 BE-08 的 `/api/reminders/quota` 与 RE-03 的
 *   `/api/reminders/policy`，这里只把响应整理成前端可渲染的视图，不复制阈值、不自行判定；
 * - 夜间 23:30–07:00 是固定安全底线（`NIGHT_QUIET_WINDOW`），自定义只能加严：
 *   关闭自定义（起止相同）只关闭「自定义时段」，不解除夜间静默；
 * - 关闭自定义时不再按「不足 5 小时」告警（BE-08 §8 C-9），并明确说明「无法表达全天静默」（C-3）；
 * - 计数 / 余量 / 时刻缺失一律保留 `null`，界面显示「暂无数据」，不用 0 冒充。
 *
 * 文案约束：不出现诊断、因果推断、跨用户比较，也不声称已接入推送通道。
 */

import { NIGHT_QUIET_WINDOW, type ReminderIntensity } from '@/lib/rules/reminder-policy'

/** 关闭自定义时写入的零长度窗口（BE-08 文档口径 `07:00–07:00`） */
export const CUSTOM_QUIET_OFF = {
  start: NIGHT_QUIET_WINDOW.end,
  end: NIGHT_QUIET_WINDOW.end,
} as const

/** PRD FR-MON-08 的提示阈值：自定义时段不足 5 小时只提示、不阻止 */
export const CUSTOM_QUIET_HINT_HOURS = 5

/** 「无法表达全天静默」的如实说明（BE-08 §8 C-3） */
export const ALL_DAY_QUIET_NOTE = `当前不支持「全天静默」：起止时间相同时表示关闭自定义时段，而不是全天不打扰；夜间 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end} 的安全底线也不能关闭。`

/** 夜间安全底线的用户话术（不出现「已关闭所有静默」这类误导） */
export const NIGHT_BASELINE_TITLE = '夜间安全底线（不可关闭）'

export const NIGHT_BASELINE_COPY = `每天 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end}，除紧急情况外，提醒只记录、不响铃、不推送。自定义免打扰只能在这条底线之外加严，不能缩短或关闭它。`

export const NIGHT_BASELINE_PENETRATION_COPY =
  '紧急情况指急性症状、自伤风险、设备无法通气；这几种每天最多穿透 1 次，形态还会受强度档位限制。'

/** 关闭自定义时的说明：只取消用户加严的那一段 */
export const CUSTOM_OFF_COPY = `只取消你自定义的加严时段；夜间 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end} 仍恒定静默，这不是「关闭全部静默」。`

export interface ReminderQuietSnapshot {
  start: string
  end: string
  source: 'profile' | 'default'
  enabled: boolean
  night: { start: string; end: string }
  active: boolean | null
  nextResumeAt: string | null
  label: string
}

export interface ReminderIntensityTierView {
  intensity: ReminderIntensity
  label: string
  minLevel: string
  cap: number
  channels: string[]
  nightChannels: string[]
}

export interface ReminderPolicySnapshot {
  intensity: ReminderIntensity
  source: 'profile' | 'default'
  dailyCap: number
  urgentDailyCap: number
  minLevel: string
  channels: string[]
  quietWindow: { start: string; end: string }
  quietEnabled: boolean
  quietSource: 'profile' | 'default'
  nightWindow: { start: string; end: string }
}

export interface ReminderQuotaView {
  at: string | null
  policy: ReminderPolicySnapshot
  tiers: ReminderIntensityTierView[]
  defaultPolicy: ReminderPolicySnapshot
  quiet: ReminderQuietSnapshot
  counts: {
    deliveredToday: number | null
    urgentToday: number | null
    sameTypeToday: number | null
  }
  remaining: number | null
  urgentRemaining: number | null
  push: { available: boolean; transport: string; note: string }
  consistency: { scope: string; note: string }
}

/** 草稿：强度 + 是否开启自定义 + 自定义起止 */
export interface ReminderDraft {
  intensity: ReminderIntensity
  customEnabled: boolean
  quietStart: string
  quietEnd: string
}

export type QuietDraftMode = 'off' | 'night-equal' | 'custom' | 'invalid'

export interface QuietDraftReview {
  mode: QuietDraftMode
  /** 自定义时段时长（小时）；关闭/非法时为 null（不写 0） */
  hours: number | null
  /** 夜间 ∪ 自定义的实际静默时长（小时）；无法计算时为 null */
  unionHours: number | null
  /** 自定义时段不足 5 小时（只提示，不阻止） */
  underFiveHours: boolean
  /** 阻止保存的原因；可保存时为 null */
  blockedReason: string | null
  headline: string
  detail: string
  warnings: string[]
  /** 无论如何都不支持全天静默 */
  allDaySupported: false
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function minutesOfDay(value: string): number | null {
  if (!TIME_RE.test(value)) return null
  const [h, m] = value.split(':').map(Number)
  return h! * 60 + m!
}

/** 单窗口分钟数（左闭右开、可跨零点）；起止相同为 0，非法为 null */
function windowMinutes(start: string, end: string): number | null {
  const s = minutesOfDay(start)
  const e = minutesOfDay(end)
  if (s === null || e === null) return null
  return e >= s ? e - s : 24 * 60 - s + e
}

function inWindow(minute: number, start: string, end: string): boolean {
  const s = minutesOfDay(start)
  const e = minutesOfDay(end)
  if (s === null || e === null || s === e) return false
  return s <= e ? minute >= s && minute < e : minute >= s || minute < e
}

/**
 * 夜间 ∪ 自定义的实际静默分钟数（展示用）。
 *
 * 只用于把「自定义不足 5 小时但夜间仍是 7.5 小时」讲清楚；判定仍由 BE-08 的
 * `isQuietAt` 负责，本函数不参与任何触达决策。
 */
export function unionQuietMinutes(start: string, end: string): number | null {
  if (windowMinutes(start, end) === null) return null
  let count = 0
  for (let minute = 0; minute < 24 * 60; minute += 1) {
    if (
      inWindow(minute, NIGHT_QUIET_WINDOW.start, NIGHT_QUIET_WINDOW.end) ||
      inWindow(minute, start, end)
    ) {
      count += 1
    }
  }
  return count
}

/** 小时数展示：整数不带小数点，半小时保留一位 */
export function formatHours(hours: number | null): string {
  if (hours === null) return '暂无数据'
  const rounded = Math.round(hours * 10) / 10
  return Number.isInteger(rounded) ? `${rounded} 小时` : `${rounded.toFixed(1)} 小时`
}

/** 计数/余量展示：缺失一律「暂无数据」，不写 0 */
export function formatCount(value: number | null, unit = '条'): string {
  return value === null ? '暂无数据' : `${value} ${unit}`
}

/** 从接口快照生成本地草稿；关闭自定义时把时间复位到夜间区间，便于重新开启 */
export function draftFromQuota(quota: ReminderQuotaView): ReminderDraft {
  const enabled = quota.quiet.enabled
  return {
    intensity: quota.policy.intensity,
    customEnabled: enabled,
    quietStart: enabled ? quota.quiet.start : NIGHT_QUIET_WINDOW.start,
    quietEnd: enabled ? quota.quiet.end : NIGHT_QUIET_WINDOW.end,
  }
}

/** 保存时写入 profile 的提醒字段：关闭自定义 = 零长度窗口 */
export function quietPatchOf(draft: ReminderDraft): { quietStart: string; quietEnd: string } {
  if (draft.customEnabled) {
    return { quietStart: draft.quietStart, quietEnd: draft.quietEnd }
  }
  return { quietStart: CUSTOM_QUIET_OFF.start, quietEnd: CUSTOM_QUIET_OFF.end }
}

/**
 * 草稿校验与解释（C-9 / C-3 的唯一入口）。
 *
 * - 关闭自定义：不计算 0 小时、不提示「不足 5 小时」，只说明夜间底线仍在；
 * - 自定义起止相同：明确阻止保存并解释「相同 = 关闭」，让用户改用开关；
 * - 自定义不足 5 小时：保留 PRD 提示，但同步说明夜间 7.5 小时仍生效、实际静默更长，避免两条提示互相打架；
 * - 任何情况都附「无法表达全天静默」。
 */
export function reviewQuietDraft(draft: ReminderDraft): QuietDraftReview {
  const allDaySupported = false as const
  if (!draft.customEnabled) {
    const union = unionQuietMinutes(NIGHT_QUIET_WINDOW.start, NIGHT_QUIET_WINDOW.end)
    return {
      mode: 'off',
      hours: null,
      unionHours: union === null ? null : union / 60,
      underFiveHours: false,
      blockedReason: null,
      headline: '自定义免打扰已关闭',
      detail: CUSTOM_OFF_COPY,
      warnings: [],
      allDaySupported,
    }
  }

  const customMinutes = windowMinutes(draft.quietStart, draft.quietEnd)
  if (customMinutes === null) {
    return {
      mode: 'invalid',
      hours: null,
      unionHours: null,
      underFiveHours: false,
      blockedReason: '免打扰时间需为 HH:MM',
      headline: '时间格式不对',
      detail: '请把起止时间改成 24 小时制的 HH:MM。',
      warnings: [],
      allDaySupported,
    }
  }
  if (customMinutes === 0) {
    const nightUnion = unionQuietMinutes(NIGHT_QUIET_WINDOW.start, NIGHT_QUIET_WINDOW.end)
    return {
      mode: 'invalid',
      hours: null,
      unionHours: nightUnion === null ? null : nightUnion / 60,
      underFiveHours: false,
      blockedReason: '起止时间相同表示关闭自定义时段，不能作为自定义窗口；请改一个不同时间，或直接用上面的开关关闭。',
      headline: '起止时间不能相同',
      detail: '相同时间表示关闭自定义时段，不是全天静默；关闭夜间底线也不在可设置范围内。',
      warnings: [],
      allDaySupported,
    }
  }

  const sameAsNight =
    draft.quietStart === NIGHT_QUIET_WINDOW.start && draft.quietEnd === NIGHT_QUIET_WINDOW.end
  if (sameAsNight) {
    const nightUnion = unionQuietMinutes(draft.quietStart, draft.quietEnd)
    return {
      mode: 'night-equal',
      hours: customMinutes / 60,
      unionHours: nightUnion === null ? null : nightUnion / 60,
      underFiveHours: false,
      blockedReason: null,
      headline: '与夜间安全底线相同',
      detail: `自定义时段 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end} 与夜间底线重合，不会额外加严。`,
      warnings: [],
      allDaySupported,
    }
  }

  const hours = customMinutes / 60
  const underFiveHours = hours < CUSTOM_QUIET_HINT_HOURS
  const warnings = underFiveHours
    ? [
        `自定义时段不足 ${CUSTOM_QUIET_HINT_HOURS} 小时：这只会额外加严，不会缩短夜间 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end}；实际静默按两者合并计算。`,
      ]
    : []
  const unionMinutes = unionQuietMinutes(draft.quietStart, draft.quietEnd)
  return {
    mode: 'custom',
    hours,
    unionHours: unionMinutes === null ? null : unionMinutes / 60,
    underFiveHours,
    blockedReason: null,
    headline: `自定义加严 ${formatHours(hours)}`,
    detail: `夜间 ${NIGHT_QUIET_WINDOW.start}–${NIGHT_QUIET_WINDOW.end} 仍静默；自定义时段 ${draft.quietStart}–${draft.quietEnd} 在这之外加严，实际静默 ${formatHours(unionMinutes === null ? null : unionMinutes / 60)}。`,
    warnings,
    allDaySupported,
  }
}

/** 强度选项的一句话说明：数值取自接口 tiers，不自行写死 */
export function intensityOptionCopy(tier: ReminderIntensityTierView): string {
  const channels = tier.channels.includes('push') ? '站内 + 推送' : '仅站内'
  return `每天最多 ${tier.cap} 条 · ${channels}`
}

/** 当前生效的一句话摘要（数值全部来自接口，缺失保留为「暂无数据」） */
export function effectiveSummary(quota: ReminderQuotaView): string {
  const tier = quota.tiers.find((t) => t.intensity === quota.policy.intensity)
  const label = tier?.label ?? quota.policy.intensity
  const quiet = quota.quiet.enabled
    ? `${quota.quiet.start}–${quota.quiet.end}（自定义）`
    : '自定义已关闭'
  return `强度 ${label} · 每日最多 ${quota.policy.dailyCap} 条 · 免打扰 ${quiet} · 夜间 ${quota.quiet.night.start}–${quota.quiet.night.end} 恒静默`
}
