/**
 * 对比基线埋点（BE-03，M2-2；AC-19）。
 *
 * 口径：
 * - 人群对比只在月报与用户主动追问时出现（PRD FR-RPT-05 第 3) 条）；
 *   月报（近 30 天）未实现，当前只有用户主动追问会落 `rpt_insight_followup`
 *   （PRD 埋点表：报告后追问或点击行动，支撑「解读后行动转化率」）。
 * - 周报的生成与查看事件（`rpt_generated` / `rpt_viewed`，MB-3 报告查看率）
 *   归 BE-01 周报聚合埋点，本服务不重复上报，避免 MB-3 分母重复计数。
 * - `followup_action`：本次请求只能确定「用户发起了追问」，无法知道后续是否产生行动，
 *   统一写 `null`（尚未发生），由 BE-06 在会话内回填；该属性已在
 *   `src/lib/tracking/events.ts` 登记为必填，缺失会在运行时被拦截。
 * - `quality`：对比窗口跨多夜，没有单一数据质量等级，写 `null`；
 *   窗口质量由 `sample_nights`（A/B 级晚数）与自身历史项的 `sampleNights` 表达。
 * - 属性只放对比状态与样本量，不含对话原文、症状描述或任何人群个体数据。
 */

import { Tracker } from '@/lib/tracking/tracker'
import type { CommonProps, TrackingEvent } from '@/lib/tracking/events'
import type { DataQuality } from '@/lib/types'
import type { WeeklyComparisonPayload } from '@/lib/reports/comparison'

export interface ComparisonTrackingInput {
  common: CommonProps
  payload: WeeklyComparisonPayload
  /** 当前窗口数据质量；对比窗口跨多夜无单一等级，调用方通常传 null */
  quality?: DataQuality | null
}

/**
 * 生成对比基线相关埋点。
 *
 * 只有「用户主动追问人群对比」产生事件：周报默认只做自身历史对比，
 * 不是新的用户行为，生成/查看事件由 BE-01 统一上报。
 */
export function buildComparisonEvents(input: ComparisonTrackingInput): TrackingEvent[] {
  const { payload } = input
  if (payload.surface !== 'user_ask') return []

  const tracker = new Tracker()
  tracker.track('rpt_insight_followup', input.common, {
    followup_type: 'population_compare',
    /** 后续动作由 BE-06 回填；本次未发生，固定 null（不写 false，避免被当成「已确认未行动」） */
    followup_action: null,
    report_type: payload.reportType,
    surface: payload.surface,
    population_status: payload.population.status,
    population_sample_size: payload.population.sampleSize,
    population_source: payload.population.source,
    window_nights: payload.windowNights,
    sample_nights: payload.sampleNights,
    /** 对比窗口跨多夜，无单一质量等级；见文件头说明 */
    quality: input.quality ?? null,
    rule_version: payload.caliber.ruleVersion,
  })
  return [...tracker.all()]
}
