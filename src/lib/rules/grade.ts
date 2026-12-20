/**
 * 结论分档（T2-3，FR-RPT-07）。
 *
 * 只有 GOOD / WATCH / ACTION 三档，禁用「正常/异常/严重/轻度」。
 * 判定输入可追溯到字段；C/D 级质量不出分档（缺失即沉默）。
 */

import type { ConclusionGrade, DataQuality } from '@/lib/types'
import type { Baseline } from '@/lib/rules/baseline'
import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import type { Maybe } from '@/lib/telemetry/fields'

export interface GradeInput {
  usageMinutes: number
  adherenceOk: boolean
  ahi: number | null
  leakP95: number | null
  /**
   * 血氧低于阈值累计分钟数（DATA-02）。
   * 只在为数字时参与判定；unsupported / parse_error / null 一律不触发（缺失即沉默）。
   */
  spo2LowMinutes?: Maybe<number>
  quality: DataQuality
  ahiBaseline?: Baseline | null
  leakBaseline?: Baseline | null
  /** 连续高 AHI 的晚数 */
  consecutiveHighAhiNights?: number
  /** 连续漏气偏高的晚数 */
  consecutiveLeakNights?: number
  /** 依从性是否达标（连续两个统计周期） */
  complianceOk?: boolean
  thresholds?: Thresholds
}

export interface GradeReason {
  code: string
  /** 判定依据的字段，追溯用 */
  field: string
  detail: string
}

export interface GradeResult {
  /** C/D 级质量时为 null */
  grade: ConclusionGrade | null
  reasons: GradeReason[]
}

export function gradeNight(input: GradeInput): GradeResult {
  const th = input.thresholds ?? DEFAULT_THRESHOLDS

  if (input.quality === 'C' || input.quality === 'D') {
    return { grade: null, reasons: [] }
  }

  const action: GradeReason[] = []
  const watch: GradeReason[] = []

  // ACTION：持续高 AHI
  if (
    input.ahi !== null &&
    input.ahi >= th.highAhiAbsolute &&
    (input.consecutiveHighAhiNights ?? 1) >= th.highAhiConsecutiveNights
  ) {
    action.push({
      code: 'HIGH_AHI_PERSISTENT',
      field: 'ahi',
      detail: `AHI ${input.ahi} 连续 ${input.consecutiveHighAhiNights ?? 1} 晚达到或超过 ${th.highAhiAbsolute}`,
    })
  }

  // ACTION：血氧异常（只有可算出的分钟数才参与，unsupported / 缺失不触发）
  if (
    typeof input.spo2LowMinutes === 'number' &&
    input.spo2LowMinutes >= th.spo2LowMinutes
  ) {
    action.push({
      code: 'SPO2_LOW',
      field: 'spo2LowMinutes',
      detail: `血氧低于 ${th.spo2LowThreshold}% 累计 ${input.spo2LowMinutes} 分钟`,
    })
  }

  // ACTION：依从性持续不达标
  if (input.complianceOk === false) {
    action.push({
      code: 'ADHERENCE_FAIL',
      field: 'complianceOk',
      detail: '依从性连续两个统计周期未达标',
    })
  }

  // WATCH：单夜 AHI 高于个人基线
  if (input.ahi !== null && input.ahiBaseline && !input.ahiBaseline.isAbsoluteFallback) {
    if (input.ahi > input.ahiBaseline.p50) {
      watch.push({
        code: 'AHI_ABOVE_BASELINE',
        field: 'ahi',
        detail: `AHI ${input.ahi} 高于个人基线中位数 ${input.ahiBaseline.p50}`,
      })
    }
  }

  // WATCH：漏气偏高
  if (input.leakP95 !== null && input.leakP95 >= th.leakP95Watch) {
    watch.push({
      code: 'LEAK_HIGH',
      field: 'leakP95',
      detail: `漏气 P95 ${input.leakP95} L/min 达到或超过 ${th.leakP95Watch}`,
    })
  }

  // WATCH：当晚未达标
  if (!input.adherenceOk) {
    watch.push({
      code: 'SHORT_USAGE',
      field: 'usageMinutes',
      detail: `使用 ${input.usageMinutes} 分钟，不足 ${th.adherenceMinMinutes} 分钟`,
    })
  }

  if (action.length > 0) {
    return { grade: 'ACTION', reasons: [...action, ...watch] }
  }
  if (watch.length > 0) {
    return { grade: 'WATCH', reasons: watch }
  }
  return { grade: 'GOOD', reasons: [] }
}
