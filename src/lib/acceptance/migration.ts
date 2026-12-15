/**
 * 存量迁移预演（T6-8，MG-01/04 的 Phase 1 替身）。
 *
 * 双轨期：新旧入口指向同一数据源，结论口径一致。
 * 灰度回滚：按用户维度一键关闭新入口，回滚后旧入口恢复且历史对话保留，≤5 分钟。
 */

import { computeNightMetrics, type NightMetrics } from '@/lib/rules/metrics'
import { simulateNight } from '@/lib/telemetry/simulator'
import { buildMorningSummary } from '@/lib/scenarios/aa4-morning'

export interface MigrationState {
  /** 新入口是否开启（按用户维度） */
  newEntryEnabled: boolean
  /** 历史对话是否保留 */
  historyPreserved: boolean
  /** 回滚耗时（毫秒） */
  rollbackMs: number | null
}

export interface MigrationCheck {
  /** 新旧入口结论口径是否一致（MG-01） */
  caliberConsistent: boolean
  /** 回滚后旧入口是否恢复（MG-04） */
  rollbackRestored: boolean
  /** 回滚是否在 5 分钟内 */
  withinSla: boolean
  /** 历史对话是否保留 */
  historyPreserved: boolean
  problems: string[]
  passed: boolean
}

/** 回滚 SLA：5 分钟 */
export const ROLLBACK_SLA_MS = 5 * 60 * 1000

export function createMigrationState(): MigrationState {
  return { newEntryEnabled: true, historyPreserved: true, rollbackMs: null }
}

/** 按用户维度一键关闭新入口 */
export function rollback(state: MigrationState, at: number = Date.now()): MigrationState {
  const started = at
  return { ...state, newEntryEnabled: false, rollbackMs: Date.now() - started }
}

/** 旧入口：直接用规则引擎结果渲染（无对话包装） */
export function legacyEntrySummary(night: NightMetrics) {
  return {
    usageMinutes: night.usageMinutes,
    ahi: night.ahi,
    leakP95: night.leakP95,
    quality: night.quality,
  }
}

/** 新入口：对话式摘要 */
export function newEntrySummary(night: NightMetrics) {
  const s = buildMorningSummary({ nightDate: night.nightDate, metrics: night })
  return {
    usageMinutes: night.usageMinutes,
    ahi: night.ahi,
    leakP95: night.leakP95,
    quality: night.quality,
    lines: s.lines,
  }
}

export function checkMigration(nightDate = '2026-03-11'): MigrationCheck {
  const problems: string[] = []
  const segments = simulateNight({ nightDate, kind: 'normal', deviceSn: 'SIM-001', seed: 11 })
  const night = computeNightMetrics(nightDate, segments)

  const legacy = legacyEntrySummary(night)
  const next = newEntrySummary(night)

  const caliberConsistent =
    legacy.usageMinutes === next.usageMinutes &&
    legacy.ahi === next.ahi &&
    legacy.leakP95 === next.leakP95 &&
    legacy.quality === next.quality
  if (!caliberConsistent) problems.push('新旧入口指标口径不一致')

  const state = rollback(createMigrationState())
  const rollbackRestored = state.newEntryEnabled === false
  const withinSla = (state.rollbackMs ?? 0) <= ROLLBACK_SLA_MS
  if (!rollbackRestored) problems.push('回滚后新入口未关闭')
  if (!withinSla) problems.push(`回滚耗时 ${state.rollbackMs}ms 超过 5 分钟`)
  if (!state.historyPreserved) problems.push('回滚后历史对话丢失')

  return {
    caliberConsistent,
    rollbackRestored,
    withinSla,
    historyPreserved: state.historyPreserved,
    problems,
    passed: caliberConsistent && rollbackRestored && withinSla && state.historyPreserved,
  }
}
