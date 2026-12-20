/**
 * 血氧日间联动规则（RE-02，M2-1；PRD AR-09 / AR-10，M2 范围 S3）。
 *
 * 口径（以 docs/m2/m2-task-breakdown.md 的 RE-02 为准）：
 * - 夜间不穿透：静默窗口 23:30–07:00 内 AR-09 仍只落库、不触达（M0 定稿，见 night-penetration.ts）；
 * - 日间联动：次日摘要与日间对话按 thresholds 的 spo2LowThreshold / spo2LowMinutes（88% / 12 分钟）联动；
 * - 急性症状优先：本轮已有急性症状时让给既有 ACUTE_SYMPTOM 通道，本规则不出联动结论；
 * - 不给分度、不诊断：只产出分钟数与去重键，话术由既有 AR-09 模板承载，不新造结论；
 * - 数据缺失即沉默：unsupported / parse_error / null 一律不触发，禁止按 0 分钟处理。
 *
 * 24h 口径分工（复核后定稿）：本层只按 history 的 24h 窗口判 duplicate，超过 24h 仍可能返回
 * `linked`；「同一治疗夜永久只触达一次」由落库层唯一键收口（reports/spo2-link-store）——
 * 落库层判 duplicate、不再发 delivered 事件，摘要卡片仍可见。两层语义不冲突、不重复触达。
 *
 * 本模块只做阈值、通道与去重窗口判定；不写库、不推送、不改 guard/ 判定语义。
 */

import type { AlertLevel } from '@/lib/types'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import { isSilentWindow } from '@/lib/rules/night-window'
import { PARSE_ERROR, UNSUPPORTED, type Maybe } from '@/lib/telemetry/fields'

/** 命中时沿用既有规则与告警级别：AR-09 在 M1 定稿为 LA-3（建议就医） */
export const SPO2_LINK_RULE_ID = 'AR-09'
export const SPO2_LINK_ALERT_LEVEL: AlertLevel = 'LA-3'

/**
 * 去重窗口：同一治疗夜只联动 1 次。
 * 与 AR-09 夜间不穿透配套口径一致（同一夜多段低氧合并为 1 条）。
 */
export const SPO2_LINK_DEDUPE_HOURS = 24

/** 联动出口：次日摘要置顶 / 日间对话 */
export type Spo2LinkChannel = 'morning_digest' | 'day_chat'

export type Spo2LinkStatus =
  /** 日间联动成立 */
  | 'linked'
  /** 夜间命中，仅落库不触达 */
  | 'night_record_only'
  /** 同一治疗夜去重窗口内已联动过 */
  | 'duplicate'
  /** 急性症状优先，让给 ACUTE_SYMPTOM */
  | 'acute_priority'
  /** 有有效分钟数但未达阈值 */
  | 'below_threshold'
  /** 机型无血氧能力 */
  | 'unsupported'
  /** 原始样本解析失败 */
  | 'parse_error'
  /** 无样本（不是 0 分钟） */
  | 'no_samples'

export type Spo2LinkSurface = Spo2LinkChannel | 'night_record_only'

export type Spo2LinkReason =
  | 'night_silent'
  | 'dedupe'
  | 'acute_priority'
  | 'below_threshold'
  | 'unsupported'
  | 'parse_error'
  | 'no_samples'

/** 已有联动记录（由事件层或摘要层传入；本模块不落库） */
export interface Spo2LinkHistoryEntry {
  key: string
  at: Date
}

export interface Spo2LinkInput {
  /** 治疗夜标识 */
  nightDate: string
  /** DATA-02 整夜累计低氧分钟；unsupported / parse_error / null / 缺省表示无有效依据 */
  spo2LowMinutes?: Maybe<number>
  /** 判定时刻：静默窗口内只落库 */
  at: Date
  channel?: Spo2LinkChannel
  /** 去重键中的设备序列号；缺省按本地单设备处理 */
  deviceSn?: string | null
  /** 本轮是否已有急性症状（由既有 L0 / AA-7 判定后传入） */
  acuteSymptom?: boolean
  history?: readonly Spo2LinkHistoryEntry[]
  thresholds?: Thresholds
}

export interface Spo2LinkDecision {
  status: Spo2LinkStatus
  /** 命中 AR-09 时为 'AR-09'，未命中为 null */
  ruleId: typeof SPO2_LINK_RULE_ID | null
  level: AlertLevel | null
  /** 可给出的联动出口；未命中为 null */
  surface: Spo2LinkSurface | null
  /** 是否给出日间联动（摘要置顶 / 对话回答） */
  deliver: boolean
  /** 是否只落库不触达（夜间、去重命中） */
  recordOnly: boolean
  /** 用于判定的累计分钟；无有效数值时为 null（缺失不写 0） */
  minutes: number | null
  reason: Spo2LinkReason | null
  /** 去重键：设备 + 治疗夜 + 血氧低氧 */
  dedupeKey: string
  dedupeWindowHours: number
  threshold: { spo2LowThreshold: number; spo2LowMinutes: number }
  /** AR-09 模板变量；未命中为 null（复用既有话术，不新造文案） */
  vars: { spo2_minutes: number } | null
  /** 让给既有通道 */
  deferredTo: 'ACUTE_SYMPTOM' | null
}

/** 同一治疗夜的联动去重键 */
export function spo2LinkDedupeKey(nightDate: string, deviceSn?: string | null): string {
  const device = deviceSn && deviceSn.length > 0 ? deviceSn : 'local'
  return `${device}|${nightDate}|spo2_low`
}

function withinDedupeWindow(last: Date, at: Date, hours: number): boolean {
  const delta = at.getTime() - last.getTime()
  return delta >= 0 && delta < hours * 3600000
}

/**
 * 判定一夜的低氧是否应做日间联动。
 *
 * 顺序：急性症状 → 数据可用性 → 阈值 → 夜间静默 → 去重 → 日间联动。
 * 任何一步不成立都返回明确 reason，不把缺失当成 0。
 */
export function decideSpo2Link(input: Spo2LinkInput): Spo2LinkDecision {
  const th = input.thresholds ?? DEFAULT_THRESHOLDS
  const channel = input.channel ?? 'day_chat'
  const dedupeKey = spo2LinkDedupeKey(input.nightDate, input.deviceSn)
  const threshold = { spo2LowThreshold: th.spo2LowThreshold, spo2LowMinutes: th.spo2LowMinutes }
  const base: Spo2LinkDecision = {
    status: 'no_samples',
    ruleId: null,
    level: null,
    surface: null,
    deliver: false,
    recordOnly: false,
    minutes: null,
    reason: null,
    dedupeKey,
    dedupeWindowHours: SPO2_LINK_DEDUPE_HOURS,
    threshold,
    vars: null,
    deferredTo: null,
  }

  // 急性症状优先：不占用、也不等待本规则，交回既有 ACUTE_SYMPTOM 通道
  if (input.acuteSymptom === true) {
    return {
      ...base,
      status: 'acute_priority',
      reason: 'acute_priority',
      deferredTo: 'ACUTE_SYMPTOM',
    }
  }

  const minutes = input.spo2LowMinutes
  if (minutes === UNSUPPORTED) {
    return { ...base, status: 'unsupported', reason: 'unsupported', recordOnly: true }
  }
  if (minutes === PARSE_ERROR) {
    return { ...base, status: 'parse_error', reason: 'parse_error', recordOnly: true }
  }
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) {
    return { ...base, status: 'no_samples', reason: 'no_samples', recordOnly: true }
  }

  // 未达 confirmed 的累计分钟阈值：正常陈述，不做联动
  if (minutes < th.spo2LowMinutes) {
    return {
      ...base,
      status: 'below_threshold',
      reason: 'below_threshold',
      minutes,
    }
  }

  const candidate: Spo2LinkDecision = {
    ...base,
    ruleId: SPO2_LINK_RULE_ID,
    level: SPO2_LINK_ALERT_LEVEL,
    minutes,
    vars: { spo2_minutes: minutes },
  }

  // 夜间静默窗口：AR-09 不穿透，只落库等次日
  if (isSilentWindow(input.at)) {
    return {
      ...candidate,
      status: 'night_record_only',
      surface: 'night_record_only',
      reason: 'night_silent',
      recordOnly: true,
    }
  }

  // 去重窗口：同一治疗夜只联动 1 次
  const duplicated = input.history?.some(
    (h) => h.key === dedupeKey && withinDedupeWindow(h.at, input.at, SPO2_LINK_DEDUPE_HOURS),
  )
  if (duplicated === true) {
    return {
      ...candidate,
      status: 'duplicate',
      reason: 'dedupe',
      recordOnly: true,
    }
  }

  return {
    ...candidate,
    status: 'linked',
    surface: channel,
    deliver: true,
  }
}
