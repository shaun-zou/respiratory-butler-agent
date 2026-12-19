/**
 * 晨间主线的基线对照（UI v2 批次 C，FR-RPT-05 / FR-MON-13 / AC-23）。
 *
 * 只读消费既有 GET /api/reports/metric 返回的 baseline：不改接口字段、不在前端重算指标；
 * 任一指标读取失败只隐藏该指标的对照行，不影响主数值、结论与主行动。
 */

import { fetchJson } from '@/lib/ui/fetch'
import { METRIC_KEYS, type BaselineView, type MetricDetailView, type MetricKey } from '@/lib/reports/metric-detail'

export type BaselineMap = Partial<Record<MetricKey, BaselineView>>

/** 三指标单位行：指标名与单位分两行，三列高度一致（方案 §4.1/§4.2） */
export const METRIC_UNIT_LABEL: Record<MetricKey, string> = {
  usage: '（时:分）',
  ahi: '（次/小时）',
  leak: '（L/min）',
}

/** 分钟数的紧凑写法（6:42），390 宽三列才放得下；只做展示，不参与计算 */
export function clockText(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return `${h}:${String(m).padStart(2, '0')}`
}

/**
 * 使用时长紧凑展示：把规则引擎给的「7 小时 39 分」显示成「7:39」。
 * 只做字符串格式化，不改数值；无法识别（如「无有效数据」）时原样返回。
 */
export function compactUsageText(value: string): string {
  const hhmm = /^(\d+)\s*小时(?:\s*(\d+)\s*分)?$/.exec(value.trim())
  if (hhmm) return `${Number(hhmm[1])}:${String(Number(hhmm[2] ?? 0)).padStart(2, '0')}`
  const minutesOnly = /^(\d+)\s*分钟$/.exec(value.trim())
  if (minutesOnly) return clockText(Number(minutesOnly[1]))
  return value
}

/** 基线对照数值：单位与三指标行保持一致 */
export function baselineValueText(key: MetricKey, p50: number): string {
  if (key === 'usage') return clockText(p50)
  if (key === 'leak') return `${p50} L/min`
  return String(p50)
}

/**
 * 三指标行的紧凑值：数值与单位分行后，值里不再重复单位。
 * 只做字符串格式化（7 小时 39 分 → 7:39、20 L/min → 20），不改判定与数值。
 */
export function compactMetricValue(key: MetricKey, value: string): string {
  if (key === 'usage') return compactUsageText(value)
  if (key === 'leak') return value.replace(/\s*L\/min$/, '')
  return value
}

/**
 * 基线对照文案：个人基线已建立时显示「基线 X」；
 * 不足 14 晚时规则引擎回退绝对标准，这里明确标「绝对标准」，不冒充个人基线（AC-23）。
 */
export function baselineLabel(key: MetricKey, baseline: BaselineView | undefined): string | null {
  if (!baseline) return null
  const value = baselineValueText(key, baseline.p50)
  return baseline.isAbsoluteFallback ? `绝对标准 ${value}` : `基线 ${value}`
}

/** 并行读取三指标基线；失败项返回空，页面自行隐藏对照行 */
export async function fetchBaselines(): Promise<BaselineMap> {
  const entries = await Promise.all(
    METRIC_KEYS.map(async (key) => {
      try {
        const data = await fetchJson<{ empty?: boolean; detail?: MetricDetailView }>(
          `/api/reports/metric?metric=${key}`,
        )
        const baseline = data.detail?.baseline
        return baseline ? ([key, baseline] as const) : null
      } catch {
        return null
      }
    }),
  )
  const map: BaselineMap = {}
  for (const entry of entries) {
    if (entry) map[entry[0]] = entry[1]
  }
  return map
}
