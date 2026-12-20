/**
 * 阈值配置与规则版本（T0-9）。
 *
 * 所有阈值集中在此，改任何一个都必须升 RULE_VERSION，
 * 版本号会随判定留痕一起落库（audit_logs.rule_version）。
 *
 * 标注「待审定」的阈值来自修订稿 §7.1 的 Phase 1 处置：
 * Phase 1 用配置值 + 版本号，不因为没有审定人而停工，但也不把初值当成结论。
 */

export interface Thresholds {
  /** 依从性达标：每晚使用时长下限（分钟） */
  adherenceMinMinutes: number
  /** 依从性达标：统计周期内达标晚数占比下限 */
  adherenceMinRatio: number
  /** 依从性告警：近 7 天使用不足的晚数阈值 */
  shortNightCount7d: number
  /** 持续高 AHI：连续晚数 */
  highAhiConsecutiveNights: number
  /** 持续高 AHI：绝对阈值（次/小时） */
  highAhiAbsolute: number
  /** 持续高 AHI：相对个人基线上升比例 */
  highAhiRelativeRise: number
  /** 血氧下限（%） */
  spo2LowThreshold: number
  /** 血氧累计超限分钟数阈值 */
  spo2LowMinutes: number
  /** 漏气 P95 关注阈值（L/min） */
  leakP95Watch: number
  /** 漏气连续晚数 */
  leakConsecutiveNights: number
  /** 事件去抖：同类事件冷却时长（分钟） */
  eventCooldownMinutes: number
  /** 事件去抖：跨晚升级所需连续晚数 */
  eventCrossNightCount: number
  /** 事件合并：同晚同类超过该次数合并为一条 */
  eventMergeCount: number
  /** 打扰预算：非安全类每日条数上限 */
  dailyAlertBudget: number
  /** 告警冷却时长（小时） */
  alertCooldownHours: number
  /** LA-4 穿透每日上限 */
  urgentPenetrationDailyMax: number
  /** 排队兜底触发（分钟） */
  queueFallbackMinutes: number
  /** 首次响应目标（分钟，紧急/高） */
  firstResponseUrgentMinutes: number
  /** 首次响应目标（分钟，常规） */
  firstResponseNormalMinutes: number
  /** 排队超时升级（分钟） */
  queueEscalateMinutes: number
  /** 坐席无响应回退（分钟） */
  agentSilentMinutes: number
  /** 紧急工单未接起告警（秒） */
  urgentNoPickupSeconds: number
  /** 工单草稿失效（小时） */
  ticketDraftExpireHours: number
  /** 重复转人工合并窗口（天） */
  ticketMergeDays: number
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  adherenceMinMinutes: 240,
  adherenceMinRatio: 0.7,
  shortNightCount7d: 3,
  highAhiConsecutiveNights: 3,
  highAhiAbsolute: 10,
  highAhiRelativeRise: 0.5,
  /** 血氧低阈值：示例数据，待审核（AR-09，#65 待医学确认） */
  spo2LowThreshold: 88,
  /** 血氧低累计分钟：示例数据，待审核（AR-09，#65 待医学确认） */
  spo2LowMinutes: 12,
  leakP95Watch: 24,
  leakConsecutiveNights: 2,
  eventCooldownMinutes: 30,
  eventCrossNightCount: 2,
  eventMergeCount: 5,
  dailyAlertBudget: 2,
  alertCooldownHours: 48,
  urgentPenetrationDailyMax: 1,
  queueFallbackMinutes: 10,
  firstResponseUrgentMinutes: 5,
  firstResponseNormalMinutes: 10,
  queueEscalateMinutes: 30,
  agentSilentMinutes: 15,
  urgentNoPickupSeconds: 30,
  ticketDraftExpireHours: 24,
  ticketMergeDays: 7,
}

/** 阈值来源：confirmed = 已审定；placeholder = 占位待确认 */
export type ThresholdProvenance = 'confirmed' | 'placeholder'

/**
 * 已审定阈值（v3，2026-12-20 负责人确认，M0 收口）：
 * - spo2LowThreshold / spo2LowMinutes：维持 88% / 12 分钟；AR-09 夜间不穿透、按 LA-3 静默只落库
 * - leakP95Watch：维持 24 L/min
 */
export const THRESHOLD_PROVENANCE: Record<keyof Thresholds, ThresholdProvenance> = {
  adherenceMinMinutes: 'placeholder',
  adherenceMinRatio: 'placeholder',
  shortNightCount7d: 'placeholder',
  highAhiConsecutiveNights: 'placeholder',
  highAhiAbsolute: 'placeholder',
  highAhiRelativeRise: 'placeholder',
  spo2LowThreshold: 'confirmed',
  spo2LowMinutes: 'confirmed',
  leakP95Watch: 'confirmed',
  leakConsecutiveNights: 'placeholder',
  eventCooldownMinutes: 'confirmed',
  eventCrossNightCount: 'confirmed',
  eventMergeCount: 'confirmed',
  dailyAlertBudget: 'confirmed',
  alertCooldownHours: 'confirmed',
  urgentPenetrationDailyMax: 'confirmed',
  queueFallbackMinutes: 'placeholder',
  firstResponseUrgentMinutes: 'placeholder',
  firstResponseNormalMinutes: 'placeholder',
  queueEscalateMinutes: 'placeholder',
  agentSilentMinutes: 'placeholder',
  urgentNoPickupSeconds: 'placeholder',
  ticketDraftExpireHours: 'confirmed',
  ticketMergeDays: 'placeholder',
}

export interface ThresholdSnapshot {
  ruleVersion: string
  thresholds: Thresholds
  /** 本次变更涉及的字段 */
  changedKeys: (keyof Thresholds)[]
}

/** 规则版本：任何阈值变更都必须递增 */
export class ThresholdRegistry {
  private current: Thresholds
  private version: number
  private history: ThresholdSnapshot[] = []

  constructor(initial: Thresholds = DEFAULT_THRESHOLDS, startVersion = 1) {
    this.current = { ...initial }
    this.version = startVersion
    this.history.push({
      ruleVersion: this.ruleVersion,
      thresholds: { ...this.current },
      changedKeys: [],
    })
  }

  get ruleVersion(): string {
    return `v${this.version}`
  }

  get thresholds(): Readonly<Thresholds> {
    return this.current
  }

  get snapshots(): readonly ThresholdSnapshot[] {
    return this.history
  }

  /** 改阈值必须走这里，版本号自动递增并留痕 */
  update(patch: Partial<Thresholds>): ThresholdSnapshot {
    const changedKeys = (Object.keys(patch) as (keyof Thresholds)[]).filter(
      (k) => patch[k] !== undefined && patch[k] !== this.current[k],
    )
    if (changedKeys.length === 0) {
      return {
        ruleVersion: this.ruleVersion,
        thresholds: { ...this.current },
        changedKeys: [],
      }
    }
    this.current = { ...this.current, ...patch }
    this.version += 1
    const snap: ThresholdSnapshot = {
      ruleVersion: this.ruleVersion,
      thresholds: { ...this.current },
      changedKeys,
    }
    this.history.push(snap)
    return snap
  }

  /** 当前哪些阈值仍是占位值 */
  placeholders(): (keyof Thresholds)[] {
    return (Object.keys(THRESHOLD_PROVENANCE) as (keyof Thresholds)[]).filter(
      (k) => THRESHOLD_PROVENANCE[k] === 'placeholder',
    )
  }
}

/**
 * 全站默认规则注册表。
 * v2：Q1/Q2/Q5/Q9 涉及判定输出词、出口与话术变更。
 * v3：M0 收口，血氧 88%/12 分钟与漏气 24 L/min 由负责人确认（AR-09 夜间不穿透），
 *     provenance 随判定留痕落 audit_logs.rule_version。
 */
export const defaultRegistry = new ThresholdRegistry(DEFAULT_THRESHOLDS, 3)
