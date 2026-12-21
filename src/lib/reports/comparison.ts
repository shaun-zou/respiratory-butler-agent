/**
 * 周报对比基线服务（BE-03，M2-2；FR-RPT-05 / M2 范围 S2）。
 *
 * 口径（以 docs/m2/m2-task-breakdown.md 的 BE-03 与 PRD V1.3.5 FR-RPT-05 为准）：
 * - 自身历史对比：默认开启。基线沿用 M1「近 14 晚滚动基线」（rules/baseline.DEFAULT_WINDOW_NIGHTS），
 *   不足 14 晚仍回退绝对标准并标注「还需 N 晚」，与 /api/reports/metric 完全同源；
 *   变化方向与幅度沿用 M1 前后半段口径（样本 <4 晚只陈述不判断），不另立第二套口径。
 * - 人群对比为辅助：PRD 第 3 条要求只在月报与用户主动追问时出现；
 *   且仅在样本量与来源可标注时给分位区间（样本 <100 不展示，D-9 推荐值），
 *   否则降级为「暂无可靠人群参照」+ 自身历史。
 * - 缺失一律 null，不写 0、不推测；不做人群定级，不新增诊断或个体判断。
 *
 * 本模块只做对比呈现：不改 guard/ 判定、阈值（88 / 12）、血氧去重与 AR-09 夜间不穿透。
 */

import type { NightMetrics } from '@/lib/rules/metrics'
import { formatUsage } from '@/lib/rules/metrics'
import { DEFAULT_WINDOW_NIGHTS, type BaselineSource } from '@/lib/rules/baseline'
import {
  buildMetricDetail,
  METRIC_KEYS,
  type MetricKey,
  type MetricPoint,
  type MetricTrend,
} from '@/lib/reports/metric-detail'

/** 人群对照最小样本：样本 <100 不展示人群对照（docs/m2/m2-scope.md D-9 推荐值） */
export const POPULATION_MIN_SAMPLE = 100

export const COMPARISON_SURFACES = ['weekly', 'monthly', 'morning', 'user_ask'] as const
export type ComparisonSurface = (typeof COMPARISON_SURFACES)[number]

/**
 * 对比服务可处理的报告位：月报不在其中。
 *
 * FR-RPT-05 要求月报用近 30 天基线，而本服务只实现周报近 14 天口径；
 * 月报本体（FR-RPT-03，P2）未落地前，`surface=monthly` 由路由返回 400，
 * 绝不用 14 晚冒充 30 天月报。
 */
export const COMPARISON_INPUT_SURFACES = ['weekly', 'morning', 'user_ask'] as const
export type ComparisonInputSurface = (typeof COMPARISON_INPUT_SURFACES)[number]

/** 月报对比基线未实现的稳定 reason（接口 400 时返回，便于调用方判别） */
export const MONTHLY_NOT_AVAILABLE_REASON = 'monthly_not_available' as const

/**
 * reportType 的契约范围（BE-06 收口 BE-03 §9 P2-3）。
 *
 * `reportType` 只表示「数据所属报告本体」——当前只有周报近 14 晚口径；
 * `surface` 表示「这次对比出现在哪里」（周报页 / 晨间摘要 / 用户主动追问），
 * 关系统一为 `surfaceRole = 'placement'`。因此 `surface=morning/user_ask` 时
 * `reportType` 仍为 `weekly`，不是把晨间摘要或追问当成一种新报告类型。
 */
export const REPORT_TYPE_SCOPE = 'underlying_report' as const
export const SURFACE_ROLE = 'placement' as const
export const REPORT_TYPE_NOTE =
  'reportType 表示数据所属报告本体（周报近 14 晚；月报未实现），不表示对比出现位置；surface=weekly/morning/user_ask 只表示这次对比出现在哪里，不改变 reportType，也不改变数据窗口。'

/**
 * 人群对比允许出现的报告位：PRD FR-RPT-05 第 3) 条——
 * 只出现于月报与用户主动追问，不进入晨间摘要，周报默认只做自身历史。
 * 月报（30 天）未实现，当前只有用户主动追问会放开人群对比。
 */
export function populationAllowedOn(surface: ComparisonInputSurface): boolean {
  return surface === 'user_ask'
}

export function isComparisonSurface(value: string): value is ComparisonSurface {
  return (COMPARISON_SURFACES as readonly string[]).includes(value)
}

/** 解析 surface 参数：缺省按周报（不放开人群对比）；非法值返回 null，由路由拒绝 */
export function parseComparisonSurface(value: string | null): ComparisonSurface | null {
  if (value === null || value.trim() === '') return 'weekly'
  const trimmed = value.trim()
  return isComparisonSurface(trimmed) ? trimmed : null
}

/** 人群分位（P25/P50/P75）：只给区间，不给人群定级 */
export interface PopulationPercentiles {
  p25: number
  p50: number
  p75: number
}

/**
 * 人群对照数据快照（由运营确认的数据来源注入）。
 *
 * 本轮 D-9 未确认、且没有可用来源，路由不注入任何快照：
 * 服务一律按「来源不可标注」降级，不内置、不伪造人群样本。
 */
export interface PopulationSnapshot {
  /** 来源标签（如「平台内同年龄段匿名分位」）；空值视为来源不可标注 */
  source: string | null
  /** 样本量；空值或非有限数视为不可标注 */
  sampleSize: number | null
  /** 年龄段（标注用，可空） */
  ageBand?: string | null
  percentiles: Partial<Record<MetricKey, PopulationPercentiles>>
}

export type PopulationStatus =
  /** 可展示：样本 ≥100 且来源可标注 */
  | 'available'
  /** 当前报告位不开放人群对比（周报/晨间） */
  | 'not_requested'
  /** 来源或样本量不可标注 */
  | 'source_unavailable'
  /** 样本量低于门槛（<100） */
  | 'sample_below_threshold'

export type PopulationBand = 'below_p25' | 'p25_p50' | 'p50_p75' | 'above_p75'

export interface PopulationComparisonItem {
  metric: MetricKey
  label: string
  unit: string
  /** 当前窗口均值；无值或人群不可用时为 null，不写 0 */
  currentValue: number | null
  currentValueText: string | null
  p25: number | null
  p50: number | null
  p75: number | null
  /** 落在哪个人群分位区间；仅 available 且有值时非 null */
  band: PopulationBand | null
  /** 只陈述区间位置，不定级 */
  text: string | null
}

export interface PopulationComparison {
  status: PopulationStatus
  /** 是否真的展示人群对照（只有 available 为 true） */
  available: boolean
  source: string | null
  sampleSize: number | null
  ageBand: string | null
  minSample: number
  items: PopulationComparisonItem[]
  /** PRD 固定标注：来源 / 样本量 / 仅供参照；不可用时说明降级 */
  note: string
}

export interface SelfComparisonItem {
  metric: MetricKey
  label: string
  unit: string
  /** 窗口均值（仅 A/B 级、该指标有值的夜）；无值为 null，不写 0 */
  windowAverage: number | null
  windowAverageText: string | null
  /** 有效样本晚数（该指标有值的夜数） */
  sampleNights: number
  /**
   * M1 近 14 晚滚动基线：数值、回退判定与 sourceLabel 原样复用，不另立口径。
   * 注意：对比服务的 note 是本模块自写的措辞（「个人基线未建立（近 14 晚还差 N 晚），当前用绝对标准对照。」），
   * 与 M1 指标详情的 sourceLabel 文案不同但语义一致，未改动 M1 文案。
   */
  baseline: {
    p50: number
    p90: number
    source: BaselineSource
    sourceLabel: string
    windowNights: number
    nightsNeeded: number
    isAbsoluteFallback: boolean
  }
  /** 与基线的差值（窗口均值 − 基线 P50）；无值时 null，不做定级 */
  baselineDeviation: { absolute: number; percent: number | null } | null
  /** 变化方向与幅度：M1 前后半段口径（<4 晚为 insufficient） */
  trend: MetricTrend
  /** 一句话陈述：只讲数值与样本晚数，不含因果措辞 */
  text: string
  /** 回退/缺失的显式标注；无则 null */
  note: string | null
}

export interface WeeklyComparisonPayload {
  /** 月报（30 天）未实现，本服务只产出周报近 14 天口径 */
  reportType: 'weekly'
  /** reportType 的契约范围：数据所属报告本体，不随 surface 改变 */
  reportTypeScope: typeof REPORT_TYPE_SCOPE
  /** surface 的契约语义：对比出现位置，不是报告类型 */
  surfaceRole: typeof SURFACE_ROLE
  /** 面向调用方的契约说明（与 reportTypeScope / surfaceRole 同义的白话版） */
  reportTypeNote: string
  surface: ComparisonInputSurface
  window: { from: string; to: string }
  windowNights: number
  /** 当前窗口有效晚数（A/B 级，与 M1 周报同口径） */
  sampleNights: number
  self: SelfComparisonItem[]
  population: PopulationComparison
  caliber: {
    note: string
    range: { from: string; to: string }
    sampleNights: number
    ruleVersion: string
  }
  isPlaceholder: true
}

export interface WeeklyComparisonInput {
  nights: NightMetrics[]
  surface?: ComparisonInputSurface
  population?: PopulationSnapshot | null
  ruleVersion?: string
}

const CALIBER_NOTE =
  '口径：治疗夜（FD-30），仅 A/B 级数据参与；自身对比沿用近 14 晚滚动基线，不足 14 晚回退绝对标准并标注；人群对照仅在样本 ≥100 且来源可标注时给分位区间，不做人群定级。'

const BAND_LABEL: Record<PopulationBand, string> = {
  below_p25: 'P25 以下',
  p25_p50: 'P25–P50',
  p50_p75: 'P50–P75',
  above_p75: 'P75 以上',
}

const SHORT_SOURCE_LABEL: Record<BaselineSource, string> = {
  self: '个人基线',
  doctor: '医生设定值',
  absolute: '绝对标准',
}

function usable(n: NightMetrics): boolean {
  return n.quality === 'A' || n.quality === 'B'
}

function averageOf(points: MetricPoint[]): number | null {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null && Number.isFinite(v))
  if (values.length === 0) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}

/** 与 M1 图表/指标详情一致的取整：使用时长取整分钟，AHI 与漏气保留 1 位 */
function roundValue(metric: MetricKey, value: number): number {
  return metric === 'usage' ? Math.round(value) : Math.round(value * 10) / 10
}

function valueText(metric: MetricKey, value: number | null): string | null {
  if (value === null) return null
  if (metric === 'usage') return formatUsage(value)
  if (metric === 'leak') return `${value} L/min`
  return String(value)
}

function bandOf(value: number | null, p: PopulationPercentiles | undefined): PopulationBand | null {
  if (value === null || !p) return null
  if (value < p.p25) return 'below_p25'
  if (value < p.p50) return 'p25_p50'
  if (value < p.p75) return 'p50_p75'
  return 'above_p75'
}

function resolvePopulationStatus(
  surface: ComparisonInputSurface,
  snapshot: PopulationSnapshot | null,
): PopulationStatus {
  // PRD 第 3) 条：周报/晨间不出现人群对比
  if (!populationAllowedOn(surface)) return 'not_requested'
  const source = snapshot?.source?.trim() ?? ''
  const sampleSize = snapshot?.sampleSize ?? null
  // 来源或样本量不可标注 → 只做自身对比（PRD 异常分支）
  if (source === '' || sampleSize === null || !Number.isFinite(sampleSize) || sampleSize <= 0) {
    return 'source_unavailable'
  }
  if (sampleSize < POPULATION_MIN_SAMPLE) return 'sample_below_threshold'
  return 'available'
}

function populationNote(
  status: PopulationStatus,
  snapshot: PopulationSnapshot | null,
  sampleSize: number | null,
): string {
  if (status === 'available') {
    const source = snapshot?.source?.trim() ?? ''
    const ageBand = snapshot?.ageBand?.trim()
    return `人群数据来自${source}${ageBand ? `（${ageBand}）` : ''}，样本 ${sampleSize}，仅供参照；只给分位区间，不做人群定级。`
  }
  if (status === 'not_requested') {
    return '人群对比只在月报或你主动询问时出现；本次只做自身历史对比。'
  }
  if (status === 'sample_below_threshold') {
    return `人群样本不足 ${POPULATION_MIN_SAMPLE}，暂不展示人群对照，只做自身历史对比。`
  }
  return '暂无可靠人群参照，只做自身历史对比。'
}

function buildSelfItem(metric: MetricKey, nights: NightMetrics[], ruleVersion: string): SelfComparisonItem {
  const detail = buildMetricDetail({ metric, nights, ruleVersion })
  const averageRaw = averageOf(detail.points)
  const windowAverage = averageRaw === null ? null : roundValue(metric, averageRaw)
  const windowAverageText = valueText(metric, windowAverage)

  const deviation =
    windowAverage === null
      ? null
      : {
          absolute: Math.round((windowAverage - detail.baseline.p50) * 10) / 10,
          percent:
            detail.baseline.p50 === 0
              ? null
              : Math.round(((windowAverage - detail.baseline.p50) / detail.baseline.p50) * 1000) / 10,
        }

  const text =
    windowAverage === null
      ? `本周没有可用的${detail.label}数据，不参与对比。`
      : detail.trend.text

  const note =
    windowAverage === null
      ? '缺失不补 0，也不做推测。'
      : detail.baseline.isAbsoluteFallback
        ? `个人基线未建立（近 ${DEFAULT_WINDOW_NIGHTS} 晚还差 ${detail.baseline.nightsNeeded} 晚），当前用${SHORT_SOURCE_LABEL[detail.baseline.source]}对照。`
        : null

  return {
    metric,
    label: detail.label,
    unit: detail.unit,
    windowAverage,
    windowAverageText,
    sampleNights: detail.sampleNights,
    baseline: {
      p50: detail.baseline.p50,
      p90: detail.baseline.p90,
      source: detail.baseline.source,
      sourceLabel: detail.baseline.sourceLabel,
      windowNights: detail.baseline.windowNights,
      nightsNeeded: detail.baseline.nightsNeeded,
      isAbsoluteFallback: detail.baseline.isAbsoluteFallback,
    },
    baselineDeviation: deviation,
    trend: detail.trend,
    text,
    note,
  }
}

function buildPopulation(
  surface: ComparisonInputSurface,
  snapshot: PopulationSnapshot | null,
  self: SelfComparisonItem[],
): PopulationComparison {
  const status = resolvePopulationStatus(surface, snapshot)
  const available = status === 'available'
  const sampleSize = available ? (snapshot?.sampleSize ?? null) : null
  const source = available ? (snapshot?.source?.trim() ?? null) : null
  const ageBand = available ? (snapshot?.ageBand?.trim() || null) : null

  const items: PopulationComparisonItem[] = self.map((item) => {
    const current = available ? item.windowAverage : null
    const p = available ? snapshot?.percentiles[item.metric] : undefined
    const band = bandOf(current, p)
    return {
      metric: item.metric,
      label: item.label,
      unit: item.unit,
      currentValue: current,
      currentValueText: current === null ? null : item.windowAverageText,
      p25: p ? p.p25 : null,
      p50: p ? p.p50 : null,
      p75: p ? p.p75 : null,
      band,
      text:
        available && band !== null && current !== null
          ? `近 ${item.sampleNights} 晚平均${item.label} ${valueText(item.metric, current)}，落在同龄人群 ${BAND_LABEL[band]} 区间（仅供参照）。`
          : null,
    }
  })

  return {
    status,
    available,
    source,
    sampleSize,
    ageBand,
    minSample: POPULATION_MIN_SAMPLE,
    items,
    note: populationNote(status, snapshot, sampleSize),
  }
}

/**
 * 组装周报对比基线载荷。
 *
 * 只实现周报近 14 天口径；月报（近 30 天，FR-RPT-05）不在入参类型内，
 * `surface=monthly` 由路由返回 400（`monthly_not_available`），此处不产出月报载荷。
 * 不传 population 时（D-9 未确认的默认状态）人群对照一律降级为自身历史，
 * 自身历史部分始终完整可用。
 */
export function buildWeeklyComparison(input: WeeklyComparisonInput): WeeklyComparisonPayload {
  const surface = input.surface ?? 'weekly'
  const population = input.population ?? null
  const ruleVersion = input.ruleVersion ?? 'v1'

  // 与 M1 周报一致：取最近 14 个治疗夜（windowNights 不因对比而改变）
  const sorted = [...input.nights].sort((a, b) => a.nightDate.localeCompare(b.nightDate)).slice(-DEFAULT_WINDOW_NIGHTS)
  const sampleNights = sorted.filter(usable).length
  const from = sorted[0]?.nightDate ?? ''
  const to = sorted[sorted.length - 1]?.nightDate ?? ''

  const self = METRIC_KEYS.map((metric) => buildSelfItem(metric, sorted, ruleVersion))

  return {
    reportType: 'weekly',
    reportTypeScope: REPORT_TYPE_SCOPE,
    surfaceRole: SURFACE_ROLE,
    reportTypeNote: REPORT_TYPE_NOTE,
    surface,
    window: { from, to },
    windowNights: DEFAULT_WINDOW_NIGHTS,
    sampleNights,
    self,
    population: buildPopulation(surface, population, self),
    caliber: {
      note: CALIBER_NOTE,
      range: { from, to },
      sampleNights,
      ruleVersion,
    },
    isPlaceholder: true,
  }
}
