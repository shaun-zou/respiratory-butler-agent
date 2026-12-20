/**
 * 血氧低于阈值累计分钟推导（DATA-02，M2-1）。
 *
 * 口径：
 * - 只统计原始分钟样本中严格低于阈值的分钟数（PRD AR-09「血氧 <88% 累计 12 分钟」）；
 * - 阈值只取 `thresholds.spo2LowThreshold`（已确认 88），不在本模块硬编码；
 * - 机型无血氧能力写 `unsupported`；样本缺失写 null（no_samples）；样本含解析失败写 `parse_error`；
 *   任何情况下都不把缺失写成 0，也不由 spo2Avg / spo2Min 反推分钟数。
 *
 * 本模块只产出字段，不判定告警级别：AR-09 夜间不穿透的语义保持不变（见 night-penetration.ts）。
 */

import { DEFAULT_THRESHOLDS, type Thresholds } from '@/lib/rules/thresholds'
import {
  PARSE_ERROR,
  UNSUPPORTED,
  isUnavailable,
  type Spo2Sample,
  type TelemetrySegment,
} from '@/lib/telemetry/fields'

/** 单个原始样本代表的分钟数（设备按分钟上报；后续接入更高频采样时在此扩展） */
export const SPO2_SAMPLE_MINUTES = 1

export type Spo2LowStatus = 'ok' | 'unsupported' | 'parse_error' | 'no_samples'

export interface Spo2LowResult {
  status: Spo2LowStatus
  /** 本次判定使用的阈值（%），来自 thresholds */
  threshold: number
  /** 低于阈值的累计分钟数；status !== 'ok' 时为 null，禁止用 0 冒充 */
  minutes: number | null
  /** 参与统计的有效分钟样本数 */
  sampleMinutes: number
}

export interface Spo2LowOptions {
  /** 阈值来源；优先使用显式 thresholds，其次全站默认注册表值 */
  thresholds?: Thresholds
  /** 仅供单测覆盖阈值边界，业务调用不要传 */
  threshold?: number
}

function resolveThreshold(options: Spo2LowOptions): number {
  if (options.threshold !== undefined) return options.threshold
  return (options.thresholds ?? DEFAULT_THRESHOLDS).spo2LowThreshold
}

/**
 * 从原始分钟样本推导「低于阈值累计分钟」。
 *
 * - 只要出现 parse_error，整夜不出数值（避免少算后被误当成正常）；
 * - 全部为 unsupported → unsupported；
 * - 没有任何可用样本 → no_samples。
 */
export function deriveSpo2LowMinutes(
  samples: readonly Spo2Sample[] | null | undefined,
  options: Spo2LowOptions = {},
): Spo2LowResult {
  const threshold = resolveThreshold(options)
  if (!samples || samples.length === 0) {
    return { status: 'no_samples', threshold, minutes: null, sampleMinutes: 0 }
  }

  let supported = 0
  let unsupported = 0
  let low = 0
  let parseError = false

  for (const sample of samples) {
    const value = sample.spo2
    if (value === PARSE_ERROR) {
      parseError = true
      continue
    }
    if (value === UNSUPPORTED) {
      unsupported += 1
      continue
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    supported += 1
    if (value < threshold) low += 1
  }

  if (parseError) {
    return { status: 'parse_error', threshold, minutes: null, sampleMinutes: supported }
  }
  if (supported === 0) {
    const status: Spo2LowStatus = unsupported > 0 ? 'unsupported' : 'no_samples'
    return { status, threshold, minutes: null, sampleMinutes: 0 }
  }

  return {
    status: 'ok',
    threshold,
    minutes: low * SPO2_SAMPLE_MINUTES,
    sampleMinutes: supported * SPO2_SAMPLE_MINUTES,
  }
}

/**
 * 按治疗夜从段上的原始样本推导整夜累计低氧分钟。
 *
 * 只接受已按治疗夜口径筛过的段；补觉段由调用方排除（DR-04）。
 */
export function deriveNightSpo2LowMinutes(
  segments: readonly TelemetrySegment[],
  options: Spo2LowOptions = {},
): Spo2LowResult {
  const threshold = resolveThreshold(options)
  if (segments.length === 0) {
    return { status: 'no_samples', threshold, minutes: null, sampleMinutes: 0 }
  }

  // 机型能力判断看聚合字段与原始样本是否同时不可用（DR-02）
  const capabilityOff = segments.every(
    (s) =>
      isUnavailable(s.spo2Avg) &&
      isUnavailable(s.spo2Min) &&
      (s.spo2Samples === undefined || s.spo2Samples.length === 0),
  )
  if (capabilityOff) {
    return { status: 'unsupported', threshold, minutes: null, sampleMinutes: 0 }
  }

  const samples = segments.flatMap((s) => s.spo2Samples ?? [])
  return deriveSpo2LowMinutes(samples, { ...options, threshold })
}
