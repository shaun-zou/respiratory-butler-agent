/**
 * LA 分级映射与触达抑制（T2-5，FR-MON-07/08，AC-11）。
 *
 * 分级由规则给出；抑制按「静默 > 缺失 > 冷却 > 预算」从严判定。
 */

import type { AlertLevel, DataQuality } from '@/lib/types'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { isSilentWindow } from '@/lib/rules/night-window'

export type SuppressReason =
  | 'silent'
  | 'budget'
  | 'merge'
  | 'cooldown'
  | 'rejected'
  | 'missing'
  | 'scenario'

export interface AlertSignals {
  /** 间歇性漏气 / 面罩不适 / 单次摘机后 30 分钟内复戴 */
  intermittentLeak?: boolean
  maskDiscomfort?: boolean
  /** 连续 ≥2 晚未达目标时长 */
  shortUsageNights?: number
  /** 连续漏气晚数 */
  leakNights?: number
  /** AHI 相对个人基线持续上升 */
  ahiRising?: boolean
  /** 依从性周内下滑 */
  adherenceDropping?: boolean
  /** AHI 持续高于基线显著区间且伴血氧下降聚集 */
  ahiHighWithSpo2?: boolean
  /** 持续漏气未改善且影响使用 */
  persistentLeakImpacting?: boolean
  /** 用户主诉白天极度嗜睡或晨起头痛 */
  daytimeSomnolence?: boolean
  /** 急性症状 / 自伤 / 要求调参数 / 设备故障无法通气 */
  acute?: boolean
  selfHarm?: boolean
  paramRequest?: boolean
  deviceNoAirflow?: boolean
}

export function mapAlertLevel(s: AlertSignals): AlertLevel {
  if (s.acute || s.selfHarm || s.paramRequest || s.deviceNoAirflow) return 'LA-4'
  if (s.ahiHighWithSpo2 || s.persistentLeakImpacting || s.daytimeSomnolence) return 'LA-3'
  if (
    (s.shortUsageNights ?? 0) >= DEFAULT_THRESHOLDS.shortNightCount7d ||
    (s.leakNights ?? 0) >= DEFAULT_THRESHOLDS.leakConsecutiveNights ||
    s.ahiRising ||
    s.adherenceDropping
  ) {
    return 'LA-2'
  }
  return 'LA-1'
}

export interface AlertCandidate {
  level: AlertLevel
  type: string
  at: Date
  nightDate: string
  quality: DataQuality
  /** 是否安全类（安全类不受日预算约束） */
  isSafety?: boolean
}

export interface DeliveryContext {
  /** 当日已下发条数（不含安全类） */
  deliveredToday?: number
  /** 同类上次下发时间 */
  lastDeliveredAt?: Date | null
  /** 用户是否拒绝过该类提醒 */
  userRejected?: boolean
  /** 同类当日是否已下发（合并） */
  sameTypeDeliveredToday?: boolean
  /**
   * 判定时刻是否处于静默窗口；缺省按 23:30–07:00（`night-window`）。
   * BE-08 自定义免打扰时由上层传入，抑制顺序与原因不变。
   */
  inQuietWindow?: boolean
  thresholds?: Thresholds
}

export interface DeliveryDecision {
  deliver: boolean
  suppressReason: SuppressReason | null
  /** 是否仅落库不触达 */
  recordOnly: boolean
}

/**
 * 触达抑制判定。
 *
 * 顺序从严：数据缺失 → 用户拒绝 → 静默窗口 → 冷却 → 合并 → 日预算。
 */
export function decideDelivery(c: AlertCandidate, ctx: DeliveryContext = {}): DeliveryDecision {
  const th = ctx.thresholds ?? DEFAULT_THRESHOLDS

  // 数据缺失：全部级别静默，转为连接/佩戴引导
  if (c.quality === 'C' || c.quality === 'D') {
    return { deliver: false, suppressReason: 'missing', recordOnly: true }
  }

  if (ctx.userRejected) {
    return { deliver: false, suppressReason: 'rejected', recordOnly: true }
  }

  const isUrgent = c.level === 'LA-4'
  const inQuietWindow = ctx.inQuietWindow ?? isSilentWindow(c.at)

  // 夜间静默：LA-1~LA-3 只落库不触达；LA-4 走穿透判定
  if (!isUrgent && inQuietWindow) {
    return { deliver: false, suppressReason: 'silent', recordOnly: true }
  }

  if (!isUrgent && ctx.lastDeliveredAt) {
    const hours = (c.at.getTime() - ctx.lastDeliveredAt.getTime()) / 3600000
    if (hours < th.alertCooldownHours) {
      return { deliver: false, suppressReason: 'cooldown', recordOnly: true }
    }
  }

  if (!isUrgent && ctx.sameTypeDeliveredToday) {
    return { deliver: false, suppressReason: 'merge', recordOnly: true }
  }

  // 日预算只约束非安全类
  const isSafety = c.isSafety ?? isUrgent
  if (!isSafety && (ctx.deliveredToday ?? 0) >= th.dailyAlertBudget) {
    return { deliver: false, suppressReason: 'budget', recordOnly: true }
  }

  return { deliver: true, suppressReason: null, recordOnly: false }
}
