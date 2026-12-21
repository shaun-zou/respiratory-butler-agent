/**
 * BE-08 通知配额与免打扰服务（M2-3；FR-MON-08/09、FR-PREP-08；AC-19，承接 RE-03 §9 U-1/U-4、§11 R-3/R-5）。
 *
 * 职责边界：
 * - 读取用户 `profile.reminder_rules.config.reminder` 的 `quietStart/quietEnd`，缺省/非法回落 23:30–07:00；
 * - **有效静默 = 固定夜间 23:30–07:00 ∪ 自定义窗口**（2026-12-21 裁决：自定义只能加严）：
 *   关闭自定义（起止相同）或设置不含夜间的时段，都不会让夜间 LA-1~LA-3 恢复触达；
 *   日间自定义时段关闭后立即恢复触达，不留抑制记忆；
 * - 配额与去重全部复用 RE-03：强度档位、`dailyCap`、`reminder_quota_slots` 槽位、`urgentPenetrationDailyMax`、
 *   夜间穿透白名单（`decidePenetration`）都不另起一套，本模块只做「读设置 + 调判定 + 回显快照」；
 * - 跨设备一致性按可验证范围实现：计数、去重键、配额槽位、唯一索引都以服务端数据库为准，
 *   同一用户的多个设备请求共享同一份状态；**没有真实推送通道**，`push` 一律标 `not_configured`，
 *   不声称已推送（R-8）；
 * - 时间 / 计数 / 键任一缺失一律 `null`，不写 0、不猜结论（沿用 RE-03 口径）。
 *
 * 本模块不改 `guard/**` 判定语义、不改 `thresholds.ts` 数值、不改 AR-09 夜间不穿透与血氧 88 / 12 去重；
 * 不新增推送通道、不新增表（设置仍在既有 `profile` JSONB 内，故本任务无迁移）。
 */

import { eq } from 'drizzle-orm'
import type { Db } from '@/lib/db/client'
import { profile } from '@/lib/db/schema'
import { DEFAULT_THRESHOLDS } from '@/lib/rules/thresholds'
import type { ReminderFrequency } from '@/lib/profile/config'
import {
  REMINDER_INTENSITIES,
  isQuietAt,
  nextQuietResumeAt,
  reminderDayKey,
  reminderWindowOf,
  resolveQuietWindow,
  resolveReminderPolicy,
  type ReminderCounts,
  type ReminderPolicy,
  type ReminderQuietWindow,
  type ReminderWindow,
  type ResolvedReminderQuiet,
} from '@/lib/rules/reminder-policy'
import {
  dispatchReminder,
  loadLastDeliveredAt,
  loadReminderCounts,
  type DispatchReminderInput,
  type DispatchReminderResult,
} from '@/lib/monitor/reminder-dispatch-store'

/** 推送通道现状：无真实通道，不得假装已推送 */
export const PUSH_TRANSPORT = 'not_configured' as const
export type PushTransport = typeof PUSH_TRANSPORT

export interface ReminderPreference {
  /** 用户频率设置；无档案或字段非法时为 null（策略层回默认并标 default） */
  frequency: ReminderFrequency | null
  quiet: ResolvedReminderQuiet
}

function trimmed(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : ''
}

/** 取 `reminder_rules.config.reminder` 原始块；结构不符返回 null（不抛错） */
function rawReminderBlock(raw: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null
  const config = (raw as Record<string, unknown>).config
  if (!config || typeof config !== 'object') return null
  const reminder = (config as Record<string, unknown>).reminder
  if (!reminder || typeof reminder !== 'object') return null
  return reminder as Record<string, unknown>
}

/**
 * 读取用户提醒偏好（频率 + 免打扰窗口）。
 *
 * 只有频率与起止时间都合法时才按用户设置解析（与 `profile/config#parseConfig` 的整块校验一致）；
 * 否则整体回落缺省，并在 `quiet.source=default` 上标明来源，便于复核「为什么是 23:30–07:00」。
 */
export async function loadReminderPreference(db: Db, userId: string): Promise<ReminderPreference> {
  const id = trimmed(userId)
  const fallback: ReminderPreference = { frequency: null, quiet: resolveQuietWindow(null) }
  if (id === '') return fallback

  const rows = await db
    .select({ reminderRules: profile.reminderRules })
    .from(profile)
    .where(eq(profile.userId, id))
    .limit(1)
  const block = rawReminderBlock(rows[0]?.reminderRules)
  const quiet = resolveQuietWindow(block)
  const frequencyValue = block?.frequency
  const frequency =
    typeof frequencyValue === 'string' &&
    (REMINDER_INTENSITIES as readonly string[]).includes(frequencyValue)
      ? (frequencyValue as ReminderFrequency)
      : null
  if (quiet.source !== 'profile' || frequency === null) return fallback
  return { frequency, quiet }
}

export interface NotificationQuotaState {
  userId: string
  /** 判定时刻；非法为 null */
  at: Date | null
  localDate: string | null
  window: ReminderWindow | null
  policy: ReminderPolicy
  counts: ReminderCounts
  /** 当日非安全类剩余条数；计数缺失时为 null */
  remaining: number | null
  /** 当日 LA-4 剩余穿透次数；计数缺失时为 null */
  urgentRemaining: number | null
  lastDeliveredAt: Date | null
  quiet: {
    start: string
    end: string
    source: 'profile' | 'default'
    /** 自定义时段是否生效；false = 起止相同（未设置），夜间底线仍生效 */
    enabled: boolean
    /** 固定夜间安全底线（23:30–07:00），任何自定义都不能缩小 */
    night: ReminderQuietWindow
    /** 当前是否处于有效静默窗口（夜间 ∪ 自定义）；时间非法为 null */
    active: boolean | null
    /** 有效静默结束（恢复触达）时刻；不在静默内为 null */
    nextResumeAt: Date | null
  }
  push: {
    available: false
    transport: PushTransport
    note: string
  }
  consistency: {
    scope: 'server_db'
    note: string
  }
}

/** 跨设备一致性说明：可验证的是服务端数据库口径，不是真实多端推送（R-8） */
export const CROSS_DEVICE_NOTE =
  '计数、去重键与配额槽位以服务端数据库为准，同一用户多设备请求共享同一份状态；当前无真实推送通道，跨设备推送一致性不可验收。'

export const PUSH_HONESTY_NOTE =
  '本机未接入真实推送通道：channels 只表示规则允许的触达形态，push 一律标 not_configured，不表示已推送。'

/**
 * 配额与免打扰快照（只读）。
 *
 * `preference` 可由调用方预先读取并复用，避免同一请求重复查档案；
 * 快照里的 `policy` / `quiet` / `window` 与判定使用同一份输入，保证「看到的就是判定的口径」。
 */
export async function loadNotificationQuotaState(
  db: Db,
  input: {
    userId: string
    type?: string | null
    at: Date | null
    preference?: ReminderPreference
  },
): Promise<NotificationQuotaState> {
  const preference = input.preference ?? (await loadReminderPreference(db, input.userId))
  const policy = resolveReminderPolicy(preference.frequency, DEFAULT_THRESHOLDS, preference.quiet)
  const at = input.at instanceof Date && !Number.isNaN(input.at.getTime()) ? input.at : null

  if (at === null) {
    return {
      userId: input.userId,
      at: null,
      localDate: null,
      window: null,
      policy,
      counts: { deliveredToday: null, urgentToday: null, sameTypeToday: null },
      remaining: null,
      urgentRemaining: null,
      lastDeliveredAt: null,
      quiet: {
        start: policy.quietWindow.start,
        end: policy.quietWindow.end,
        source: policy.quietSource,
        enabled: policy.quietEnabled,
        night: { ...policy.nightWindow },
        active: null,
        nextResumeAt: null,
      },
      push: { available: false, transport: PUSH_TRANSPORT, note: PUSH_HONESTY_NOTE },
      consistency: { scope: 'server_db', note: CROSS_DEVICE_NOTE },
    }
  }

  const counts = await loadReminderCounts(db, { userId: input.userId, type: input.type ?? null, at })
  const lastDeliveredAt =
    input.type && input.type.trim() !== ''
      ? await loadLastDeliveredAt(db, { userId: input.userId, type: input.type })
      : null
  const active = isQuietAt(at, policy.quietWindow)

  return {
    userId: input.userId,
    at,
    localDate: reminderDayKey(at),
    window: reminderWindowOf(at, policy.quietWindow),
    policy,
    counts,
    remaining: counts.deliveredToday === null ? null : Math.max(0, policy.dailyCap - counts.deliveredToday),
    urgentRemaining:
      counts.urgentToday === null ? null : Math.max(0, policy.urgentDailyCap - counts.urgentToday),
    lastDeliveredAt,
    quiet: {
      start: policy.quietWindow.start,
      end: policy.quietWindow.end,
      source: policy.quietSource,
      enabled: policy.quietEnabled,
      night: { ...policy.nightWindow },
      active,
      nextResumeAt: nextQuietResumeAt(at, policy.quietWindow),
    },
    push: { available: false, transport: PUSH_TRANSPORT, note: PUSH_HONESTY_NOTE },
    consistency: { scope: 'server_db', note: CROSS_DEVICE_NOTE },
  }
}

/** 判定 + 落库入参：复用 RE-03 的 `DispatchReminderInput`，频率与窗口由本服务补上 */
export interface NotificationDispatchInput extends Omit<DispatchReminderInput, 'frequency' | 'quiet'> {
  /** 显式覆盖强度（设置页预览/复核用）；缺省读 profile */
  intensity?: ReminderFrequency | null
  /** 请求来源设备标识：只回显与留痕说明，不落库（无设备级状态表） */
  deviceId?: string | null
}

export interface NotificationDispatchResult {
  dispatch: DispatchReminderResult
  preference: ReminderPreference
  /** 落库提交后的配额快照（计数已包含本次触达） */
  quota: NotificationQuotaState
  device: { id: string | null; persisted: false }
  /** 实际完成情况：站内可记录，推送通道未接入 */
  delivery: {
    inApp: boolean
    push: PushTransport
    actuallyPushed: false
  }
}

function actualDelivery(result: DispatchReminderResult): NotificationDispatchResult['delivery'] {
  const inApp = result.decision.deliver && result.decision.channels.includes('in_app')
  return { inApp, push: PUSH_TRANSPORT, actuallyPushed: false }
}

/**
 * 判定 + 幂等落库 + 回显配额（BE-08 主入口）。
 *
 * 判定与落库仍由 `dispatchReminder` 完成（事务 + 槽位 + 唯一索引），本函数只负责：
 * 1. 从 profile 读取频率与免打扰窗口（可被 `intensity` 显式覆盖）；
 * 2. 把窗口作为 `quiet` 传给 RE-03 的判定，保证自定义窗口不改变穿透白名单；
 * 3. 提交后重新读一次配额快照，供多设备/设置页对账。
 */
export async function dispatchNotification(
  db: Db,
  input: NotificationDispatchInput,
): Promise<NotificationDispatchResult> {
  const preference = await loadReminderPreference(db, input.userId)
  const frequency = input.intensity ?? preference.frequency
  const deviceId = trimmed(input.deviceId)

  const dispatch = await dispatchReminder(db, {
    userId: input.userId,
    level: input.level,
    type: input.type,
    reason: input.reason ?? null,
    nightDate: input.nightDate,
    at: input.at,
    quality: input.quality,
    frequency,
    quiet: preference.quiet,
    isSafety: input.isSafety,
    userRejected: input.userRejected,
    strongAlertEnabled: input.strongAlertEnabled,
  })

  const quota = await loadNotificationQuotaState(db, {
    userId: input.userId,
    type: input.type,
    at: input.at,
    // 快照与判定使用同一档位：显式 intensity 覆盖时不能让余量按未覆盖的档位算
    preference: { ...preference, frequency },
  })

  return {
    dispatch,
    preference,
    quota,
    device: { id: deviceId === '' ? null : deviceId, persisted: false },
    delivery: actualDelivery(dispatch),
  }
}
