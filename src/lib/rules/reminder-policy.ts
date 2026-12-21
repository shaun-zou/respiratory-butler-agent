/**
 * RE-03 提醒强度与频控策略（M2-3；PRD FR-MON-08/09、§7.4；AC-11 回归 / AC-18 部分）。
 *
 * 口径来源（不新增阈值数值，只读既有权衡表）：
 * - 静默窗口 23:30–07:00：LA-1~LA-3 只落库不触达；LA-4 可穿透、每日 ≤1（`urgentPenetrationDailyMax`）；
 * - 非安全类主动推送每日 ≤2 条（`dailyAlertBudget`），跨渠道同因只算 1 条；
 * - 强度三档（少/默认/多）只决定「哪些级别允许主动打扰 + 每日上限 + 渠道」，不改变医学判定与话术；
 * - 低档用户按 FR-MON-08 可把 LA-4 降级为「仅站内强提醒不推送」，不可全关。
 *
 * 判定全部确定性：给定同样的输入与计数，输出恒定；不从模型侧取任何结论。
 * 计数 / 去重键 / 时间窗口缺失一律返回 `null`，并按「缺失即沉默」只落库（不猜 0）。
 *
 * 本模块不改 `rules/thresholds.ts` 的数值、不改 `rules/alerts.ts#decideDelivery` 的语义，
 * 也不改 AR-09 夜间不穿透与血氧 88 / 12 去重；频控基线直接复用 `decideDelivery`，
 * 只在它之上叠加档位准入与 LA-4 每日上限（阈值对象为副本，不触碰全局注册表）。
 */

import type { AlertLevel, DataQuality } from '@/lib/types'
import { ALERT_ORDER } from '@/lib/types'
import { decideDelivery, type AlertCandidate, type AlertSignals, type SuppressReason } from '@/lib/rules/alerts'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { isSilentWindow } from '@/lib/rules/night-window'
import {
  decidePenetration,
  type PenetrationDecision,
} from '@/lib/rules/night-penetration'
import type { ReminderFrequency } from '@/lib/profile/config'

/** 提醒强度三档，取值与 `profile.reminder.frequency` 同源（low/normal/high） */
export const REMINDER_INTENSITIES = ['low', 'normal', 'high'] as const
export type ReminderIntensity = (typeof REMINDER_INTENSITIES)[number]

/** 缺省档位：与 `profile/config.ts#DEFAULT_CONFIG.reminder.frequency` 一致 */
export const DEFAULT_REMINDER_INTENSITY: ReminderIntensity = 'normal'

/** 触达渠道：站内强标记 / 推送（夜间只允许这两种，禁止语音、震动、全屏） */
export const REMINDER_CHANNELS = ['in_app', 'push'] as const
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number]

/** 时间窗口：静默窗口 / 日间 */
export const REMINDER_WINDOWS = ['quiet', 'daytime'] as const
export type ReminderWindow = (typeof REMINDER_WINDOWS)[number]

/** 去重键分隔符：`userId|type|nightDate|localDate|window` */
export const REMINDER_DEDUPE_SEPARATOR = '|'

/** 段内转义：分隔符与转义符自身必须转义，避免 `a|b` 这类 type 伪造出新的键段 */
export function escapeReminderKeySegment(value: string): string {
  return value.replace(/%/g, '%25').replace(/\|/g, '%7C')
}

export interface IntensityTier {
  intensity: ReminderIntensity
  label: string
  /** 允许主动触达的最低告警级别；LA-4 恒放行（安全类不看档位） */
  minLevel: AlertLevel
  /** 档位自带的非安全类每日上限（最终上限再与 dailyAlertBudget 取小） */
  cap: number
  /** 日间触达渠道 */
  channels: readonly ReminderChannel[]
  /** 静默窗口内 LA-4 的触达形态 */
  nightChannels: readonly ReminderChannel[]
}

/**
 * 强度分档表（唯一口径，测试与文档直接引用）。
 *
 * - low  少一些：只发 LA-3/LA-4，非安全类每日 1 条，仅站内；夜间 LA-4 只站内强标记；
 * - normal 默认：LA-2~LA-4，非安全类每日 2 条，站内 + 推送；
 * - high 多一些：LA-1~LA-4，非安全类每日仍 ≤2 条（PRD 硬上限，档位不放宽）。
 */
export const INTENSITY_TIERS: Record<ReminderIntensity, IntensityTier> = {
  low: {
    intensity: 'low',
    label: '少一些',
    minLevel: 'LA-3',
    cap: 1,
    channels: ['in_app'],
    nightChannels: ['in_app'],
  },
  normal: {
    intensity: 'normal',
    label: '默认',
    minLevel: 'LA-2',
    cap: 2,
    channels: ['in_app', 'push'],
    nightChannels: ['in_app', 'push'],
  },
  high: {
    intensity: 'high',
    label: '多一些',
    minLevel: 'LA-1',
    cap: 2,
    channels: ['in_app', 'push'],
    nightChannels: ['in_app', 'push'],
  },
}

export interface ReminderPolicy {
  intensity: ReminderIntensity
  /** 档位来源：用户设置 / 缺省回退 */
  source: 'profile' | 'default'
  /** 非安全类每日触达上限 = min(档位上限, dailyAlertBudget) */
  dailyCap: number
  /** LA-4 每日穿透上限（沿用 urgentPenetrationDailyMax） */
  urgentDailyCap: number
  /** 允许主动触达的最低级别 */
  minLevel: AlertLevel
  /** 日间渠道 */
  channels: ReminderChannel[]
  /** 静默窗口内 LA-4 渠道 */
  nightChannels: ReminderChannel[]
  /** 非安全类在静默窗口内一律只落库、次日再触达（D-3 / §7.4） */
  deferToMorning: true
  /** 静默窗口起止（只读展示，真实判定见 night-window） */
  quietWindow: { start: string; end: string }
}

function isIntensity(v: unknown): v is ReminderIntensity {
  return typeof v === 'string' && (REMINDER_INTENSITIES as readonly string[]).includes(v)
}

/**
 * 由用户频率设置解析确定性策略。
 * 未设置或取值非法时回退默认档（normal），并在 `source` 上标出来源，便于复核。
 */
export function resolveReminderPolicy(
  setting: ReminderFrequency | string | null | undefined,
  thresholds: Thresholds = DEFAULT_THRESHOLDS,
): ReminderPolicy {
  const known = isIntensity(setting)
  const intensity = known ? setting : DEFAULT_REMINDER_INTENSITY
  const tier = INTENSITY_TIERS[intensity]
  return {
    intensity,
    source: known ? 'profile' : 'default',
    dailyCap: Math.min(tier.cap, thresholds.dailyAlertBudget),
    urgentDailyCap: thresholds.urgentPenetrationDailyMax,
    minLevel: tier.minLevel,
    channels: [...tier.channels],
    nightChannels: [...tier.nightChannels],
    deferToMorning: true,
    quietWindow: { start: '23:30', end: '07:00' },
  }
}

/** 一键回默认：与用户设置无关的固定策略，供「恢复默认」按钮直接使用 */
export function defaultReminderPolicy(thresholds: Thresholds = DEFAULT_THRESHOLDS): ReminderPolicy {
  return resolveReminderPolicy(null, thresholds)
}

/** 本地日期（YYYY-MM-DD）；非法时间为 null，不用空串或 0 冒充 */
export function reminderDayKey(at: Date | null | undefined): string | null {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return null
  const y = at.getFullYear()
  const m = String(at.getMonth() + 1).padStart(2, '0')
  const d = String(at.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 当日计数窗口 [00:00, 次日 00:00)；非法时间为 null */
export function reminderDayWindow(at: Date | null | undefined): { start: Date; end: Date } | null {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return null
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate())
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1)
  return { start, end }
}

/** 时间所处窗口；非法时间为 null */
export function reminderWindowOf(at: Date | null | undefined): ReminderWindow | null {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return null
  return isSilentWindow(at) ? 'quiet' : 'daytime'
}

export interface ReminderKeyInput {
  userId: string | null | undefined
  type: string | null | undefined
  nightDate: string | null | undefined
  at: Date | null | undefined
}

function trimmed(v: string | null | undefined): string | null {
  if (typeof v !== 'string') return null
  const t = v.trim()
  return t === '' ? null : t
}

/**
 * 去重键：`userId|type|nightDate|localDate|window`。
 *
 * - 四段任一缺失（含非法时间）都返回 null，调用方必须按「缺失即沉默」处理；
 * - 同一治疗夜同一类型的同一窗口只落 1 行，重复/并发请求收敛到同一行（唯一索引兜底）；
 * - 静默窗口内只落库的行与次日日间行窗口不同，互不占用，保证次日仍可触达。
 */
export function reminderDedupeKey(input: ReminderKeyInput): string | null {
  const userId = trimmed(input.userId)
  const type = trimmed(input.type)
  const nightDate = trimmed(input.nightDate)
  const localDate = reminderDayKey(input.at)
  const window = reminderWindowOf(input.at)
  if (!userId || !type || !nightDate || !localDate || !window) return null
  return [userId, type, nightDate, localDate, window]
    .map(escapeReminderKeySegment)
    .join(REMINDER_DEDUPE_SEPARATOR)
}

/** 在 `decideDelivery` 的抑制原因上新增确定性原因（不改变既有原因语义） */
export type ReminderSuppressReason =
  | SuppressReason
  | 'intensity'
  | 'urgent_cap'
  /** 夜间 LA-4 未命中穿透白名单（AR-21 / AR-16 等），只落库到次日 */
  | 'not_penetrable'

/**
 * 告警信号 → 夜间穿透 reason 码（P1-1）。
 *
 * 级别仍由 `mapAlertLevel` 判定，本函数只补「能不能在静默窗口内穿透」的场景码：
 * 急性症状 / 自伤 / 设备无法通气可穿透；AR-21 调参数等 LA-4 场景返回不可穿透码，
 * 未知场景返回 null（按不穿透处理，不靠级别猜）。
 */
export function penetrationReasonOf(signals: AlertSignals): string | null {
  if (signals.selfHarm) return 'SELF_HARM'
  if (signals.acute) return 'ACUTE_SYMPTOM'
  if (signals.deviceNoAirflow) return 'DEVICE_NO_AIRFLOW'
  if (signals.paramRequest) return 'PARAM_REQUEST'
  return null
}

export interface ReminderCandidateInput {
  /** 归属用户：去重键与计数都按用户隔离，不做跨用户比较 */
  userId: string
  level: AlertLevel
  /** 提醒类型（同类合并与冷却的维度） */
  type: string
  /** 触发场景码：`penetrationReasonOf` 或既有 PenetrationReason；缺失按不穿透 */
  reason?: string | null
  nightDate: string
  at: Date | null
  quality: DataQuality
  isSafety?: boolean
  /** 用户是否显式开启强提醒：只影响夜间可穿透时的 30 秒延迟，不影响是否穿透 */
  strongAlertEnabled?: boolean
}

/** 频控计数：无法确定时必须是 null，禁止用 0 代替 */
export interface ReminderCounts {
  /** 当日已触达的非安全类条数 */
  deliveredToday: number | null
  /** 当日已触达的 LA-4 条数 */
  urgentToday: number | null
  /** 同类当日已触达条数（合并判定）；未指定类型时为 null */
  sameTypeToday: number | null
}

export interface ReminderContext {
  counts: ReminderCounts
  /** 同类上次触达时间（冷却判定）；无记录为 null */
  lastDeliveredAt?: Date | null
  /** 用户拒绝过该类提醒 */
  userRejected?: boolean
  policy: ReminderPolicy
  thresholds?: Thresholds
}

export interface ReminderDecision {
  deliver: boolean
  recordOnly: boolean
  suppressReason: ReminderSuppressReason | null
  /** 本次触达形态；不触达时为空数组 */
  channels: ReminderChannel[]
  policy: ReminderPolicy
  level: AlertLevel
  window: ReminderWindow | null
  localDate: string | null
  dedupeKey: string | null
  counts: ReminderCounts
  /** 夜间 LA-4 的穿透判定（含允许形态、强提醒延迟、是否安全告警）；其余情况为 null */
  penetration: PenetrationDecision | null
}

function suppress(
  reason: ReminderSuppressReason,
  base: Omit<ReminderDecision, 'deliver' | 'recordOnly' | 'suppressReason' | 'channels'>,
): ReminderDecision {
  return { ...base, deliver: false, recordOnly: true, suppressReason: reason, channels: [] }
}

/** 夜间 LA-4 触达形态：由穿透白名单给出的 allowedForms 映射为渠道，且受强度档位收敛 */
function nightChannelsFor(penetration: PenetrationDecision, policy: ReminderPolicy): ReminderChannel[] {
  const allowed = new Set<ReminderChannel>(
    penetration.allowedForms.map((form) => (form === 'notification' ? 'push' : 'in_app')),
  )
  return REMINDER_CHANNELS.filter((ch) => allowed.has(ch) && policy.nightChannels.includes(ch))
}

/**
 * 提醒触达决策（确定性，顺序从严；注释与实现逐条对应）：
 *
 * 1. 输入缺失（时间 / 去重键 / 三项计数）→ `missing`，只落库留痕，不猜 0；
 * 2. `decideDelivery` 既有语义：数据质量 C/D → `missing`；用户拒绝 → `rejected`；
 *    静默窗口内 LA-1~LA-3 → `silent`；冷却 → `cooldown`；同类合并 → `merge`；
 *    非安全类日上限（档位上限）→ `budget`；
 * 3. 夜间 LA-4 → `decidePenetration` 白名单：未命中（AR-21 / AR-16 等）→ `not_penetrable`，
 *    当日已达上限 → `urgent_cap`；命中则按 `allowedForms` 给渠道，强提醒延迟取用户开关
 *    （`strongAlertEnabled=true` 才 30 秒，未开/未传一律 0，见 FR-MON-10）；
 * 4. 档位准入：低于档位最低级别的非安全类 → `intensity`（LA-4 不看档位）；
 * 5. 日间 LA-4 每日上限（`urgentPenetrationDailyMax`）→ `urgent_cap`。
 */
export function decideReminder(c: ReminderCandidateInput, ctx: ReminderContext): ReminderDecision {
  const thresholds = ctx.thresholds ?? DEFAULT_THRESHOLDS
  const policy = ctx.policy
  const localDate = reminderDayKey(c.at)
  const window = reminderWindowOf(c.at)
  const dedupeKey = reminderDedupeKey({ userId: c.userId, type: c.type, nightDate: c.nightDate, at: c.at })
  const counts: ReminderCounts = { ...ctx.counts }

  const base: Omit<ReminderDecision, 'deliver' | 'recordOnly' | 'suppressReason' | 'channels'> = {
    policy,
    level: c.level,
    window,
    localDate,
    dedupeKey,
    counts,
    penetration: null,
  }

  // 1. 时间 / 键 / 计数任一缺失：不触达、不猜 0（夜间与日间同样从严）
  if (localDate === null || window === null || dedupeKey === null) return suppress('missing', base)
  if (counts.deliveredToday === null || counts.urgentToday === null || counts.sameTypeToday === null) {
    return suppress('missing', base)
  }

  // 2. 复用既有抑制语义（缺失/拒绝/静默/冷却/合并/日上限），日上限换成档位上限
  const candidate: AlertCandidate = {
    level: c.level,
    type: c.type,
    at: c.at as Date,
    nightDate: c.nightDate,
    quality: c.quality,
    isSafety: c.isSafety,
  }
  const tiered: Thresholds = { ...thresholds, dailyAlertBudget: policy.dailyCap }
  const baseDecision = decideDelivery(candidate, {
    deliveredToday: counts.deliveredToday,
    lastDeliveredAt: ctx.lastDeliveredAt ?? null,
    userRejected: ctx.userRejected,
    sameTypeDeliveredToday: counts.sameTypeToday > 0,
    thresholds: tiered,
  })
  if (!baseDecision.deliver) {
    return suppress(baseDecision.suppressReason ?? 'missing', base)
  }

  const isUrgent = c.level === 'LA-4'

  // 3. 夜间 LA-4：按穿透白名单的场景码判定，不看级别硬猜
  if (isUrgent && window === 'quiet') {
    const penetration = decidePenetration({
      reason: c.reason ?? '',
      alertLevel: c.level,
      at: c.at as Date,
      alreadyPenetratedToday: counts.urgentToday,
      strongAlertEnabled: c.strongAlertEnabled === true,
      thresholds,
    })
    if (!penetration.penetrate) {
      const reason: ReminderSuppressReason =
        penetration.suppressedReason === 'daily_cap' ? 'urgent_cap' : 'not_penetrable'
      return { ...suppress(reason, base), penetration }
    }
    return {
      ...base,
      penetration,
      deliver: true,
      recordOnly: false,
      suppressReason: null,
      channels: nightChannelsFor(penetration, policy),
    }
  }

  // 4. 档位准入：低档不主动打扰 LA-1/LA-2，默认档不主动打扰 LA-1；安全类不看档位
  if (!isUrgent && ALERT_ORDER[c.level] < ALERT_ORDER[policy.minLevel]) {
    return suppress('intensity', base)
  }

  // 5. 日间 LA-4 每日上限（夜间已在穿透判定里按同一阈值处理）
  if (isUrgent && counts.urgentToday >= policy.urgentDailyCap) {
    return suppress('urgent_cap', base)
  }

  // 走到这里只可能是日间（夜间的 LA-1~LA-3 已在第 2 步静默、LA-4 已在第 3 步穿透判定）
  return {
    ...base,
    deliver: true,
    recordOnly: false,
    suppressReason: null,
    channels: [...policy.channels],
  }
}
