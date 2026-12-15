/**
 * 个人基线（T2-2，FR-MON-13，AC-23）。
 *
 * 用分位数而非均值；窗口默认 14 晚；不足时回退绝对标准并明确标注；
 * 医生值优先且不可被自动覆盖。
 */

export type BaselineSource = 'self' | 'doctor' | 'absolute'

export interface Baseline {
  metric: string
  p50: number
  p90: number
  windowNights: number
  source: BaselineSource
  frozen: boolean
  /** 绝对标准兜底时为 true，界面必须标注「基线未建立」 */
  isAbsoluteFallback: boolean
}

export const DEFAULT_WINDOW_NIGHTS = 14

export interface BaselineInput {
  metric: string
  /** 该指标的历史取值，按时间升序；调用方负责过滤质量 */
  values: number[]
  windowNights?: number
  /** 医生设定的基线，存在时优先且不可覆盖 */
  doctorBaseline?: { p50: number; p90: number } | null
  /** 绝对标准（回退用） */
  absolute?: { p50: number; p90: number } | null
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]!
  const pos = (sorted.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo)
}

function round1(v: number): number {
  return Math.round(v * 10) / 10
}

export function computeBaseline(input: BaselineInput): Baseline {
  const window = input.windowNights ?? DEFAULT_WINDOW_NIGHTS

  // 医生值优先，且不可被自动计算覆盖
  if (input.doctorBaseline) {
    return {
      metric: input.metric,
      p50: round1(input.doctorBaseline.p50),
      p90: round1(input.doctorBaseline.p90),
      windowNights: window,
      source: 'doctor',
      frozen: true,
      isAbsoluteFallback: false,
    }
  }

  const usable = input.values.filter((v) => Number.isFinite(v))
  if (usable.length >= window) {
    const sorted = [...usable].slice(-window).sort((a, b) => a - b)
    return {
      metric: input.metric,
      p50: round1(quantile(sorted, 0.5)),
      p90: round1(quantile(sorted, 0.9)),
      windowNights: window,
      source: 'self',
      frozen: false,
      isAbsoluteFallback: false,
    }
  }

  // 夜数不足：回退绝对标准并标注（AC-23）
  const abs = input.absolute
  return {
    metric: input.metric,
    p50: abs ? round1(abs.p50) : 0,
    p90: abs ? round1(abs.p90) : 0,
    windowNights: usable.length,
    source: 'absolute',
    frozen: false,
    isAbsoluteFallback: true,
  }
}

/** 还差多少晚才能建立个人基线 */
export function nightsNeeded(values: number[], window = DEFAULT_WINDOW_NIGHTS): number {
  const usable = values.filter((v) => Number.isFinite(v)).length
  return Math.max(0, window - usable)
}

/** 相对基线的偏离幅度 */
export function deviation(value: number, baseline: Baseline): {
  ratio: number
  above: boolean
  aboveP90: boolean
} {
  if (baseline.p50 === 0) return { ratio: 0, above: false, aboveP90: false }
  const ratio = value / baseline.p50
  return {
    ratio: Math.round(ratio * 1000) / 1000,
    above: value > baseline.p50,
    aboveP90: value > baseline.p90,
  }
}
