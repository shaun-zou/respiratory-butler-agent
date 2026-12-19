/**
 * PG-02 晨间摘要详情的展示口径（FR-RPT-01/07/08/11，AC-09）。
 *
 * 只做「接口载荷 → 页面可见内容」的确定性映射，不重算任何指标：
 * - B 级在结论前标注「基于 N 晚样本」；
 * - C/D 级不出结论，只给核对指引；
 * - 未使用 / 设备离线 / 数据缺失按 FR-RPT-01 的兜底分支给一句事实 + 一个主行动。
 */

import type { DataQuality } from '@/lib/types'
import { missingMetricText, type MorningBranch, type MorningMetricRow } from '@/lib/scenarios/aa4-morning'
import type { MorningReportPayload } from '@/lib/reports/morning'

export interface MorningMetricView {
  /** 指标键：页面据此补单位行与基线对照，不重算数值 */
  key: 'usage' | 'ahi' | 'leak'
  label: string
  /** 缺失时按数据质量显示「无有效数据 / 未上报」，绝不填 0 */
  value: string
  available: boolean
}

export interface MorningActionView {
  label: string
  href: string
}

export interface MorningView {
  /** ready：正常出结论；partial：C/D 级不出结论；empty：未使用 / 离线 / 缺失 */
  kind: 'ready' | 'partial' | 'empty'
  metrics: MorningMetricView[]
  conclusion: string | null
  /** C/D 级时替代结论的核对说明 */
  conclusionNote: string | null
  advice: string | null
  /** B 级样本标注 */
  sampleNote: string | null
  followUps: MorningActionView[]
  action: MorningActionView | null
  lines: string[]
  quality: DataQuality | null
  branch: MorningBranch
  ruleVersion: string
}

export const PARTIAL_NOTE = '数据质量不足，先核对设备与佩戴情况，暂不出结论。'

function isEmptyBranch(branch: MorningBranch): boolean {
  return branch !== 'normal'
}

function emptyAction(branch: MorningBranch): MorningActionView {
  if (branch === 'not_used') {
    return { label: '说明昨晚的情况', href: `/chat?q=${encodeURIComponent('昨晚没有戴设备')}` }
  }
  return { label: '检查设备连接', href: '/setup' }
}

function metricViews(payload: MorningReportPayload): MorningMetricView[] {
  const missing = missingMetricText(payload.branch)
  return payload.metrics.map((row: MorningMetricRow) => ({
    key: row.key,
    label: row.label,
    value: row.available && row.value !== null ? row.value : missing,
    available: row.available,
  }))
}

function followUps(payload: MorningReportPayload): MorningActionView[] {
  return payload.followUps.map((label) => ({
    label,
    href: `/chat?q=${encodeURIComponent(label)}`,
  }))
}

export function buildMorningView(payload: MorningReportPayload): MorningView {
  const metrics = metricViews(payload)
  const ups = followUps(payload)

  if (isEmptyBranch(payload.branch)) {
    return {
      kind: 'empty',
      metrics,
      conclusion: null,
      conclusionNote: null,
      advice: payload.advice,
      sampleNote: null,
      followUps: ups,
      action: emptyAction(payload.branch),
      lines: payload.lines,
      quality: payload.quality,
      branch: payload.branch,
      ruleVersion: payload.ruleVersion,
    }
  }

  // C/D 级不出结论（PG-02 状态补充 / EX-03）
  const partial = payload.quality === 'C' || payload.quality === 'D'
  const sampleNote =
    payload.quality === 'B'
      ? `基于 ${payload.sampleNights} 晚样本`
      : partial
        ? '样本不足，不出结论'
        : null

  return {
    kind: partial ? 'partial' : 'ready',
    metrics,
    conclusion: partial ? null : payload.conclusion,
    conclusionNote: partial ? PARTIAL_NOTE : null,
    // C/D 级仍给核对指引（AA-4 在 grade 为 null 时已换成不含数值的检查动作）
    advice: payload.advice,
    sampleNote,
    followUps: ups,
    action: null,
    lines: payload.lines,
    quality: payload.quality,
    branch: payload.branch,
    ruleVersion: payload.ruleVersion,
  }
}
