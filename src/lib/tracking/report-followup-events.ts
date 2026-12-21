/**
 * 报告内追问埋点（BE-06；FR-RPT-08 / AC-19）。
 *
 * 事件：`rpt_insight_followup`（PRD 埋点表「报告后追问或点击行动」）。
 * - `followup_id`：同一轮追问的幂等键，`persistTrackingEvents` 以它为去重键，
 *   重试 / 刷新 / 并发请求只落一条事件（收口 BE-03 §9 P2-1）；
 * - `followup_action`：显式三值——`unknown`（尚未发生）/ `action_taken` / `no_action`，
 *   不再用 null 承担两种含义（收口 BE-03 §9 P2-1 与 BE-06 四项链路第 1 项）；
 * - `report_type`：数据所属报告本体（周报近 14 晚），不随 `surface` 改变；
 * - `anchor_report` / `anchor_metric`：被追问报告与指标，支撑「可回到原指标」；
 * - 属性只放类型、状态与样本量，不含问题原文、症状描述或任何人群个体数据。
 */

import { Tracker } from '@/lib/tracking/tracker'
import type { CommonProps, TrackingEvent } from '@/lib/tracking/events'
import type { DataQuality } from '@/lib/types'
import type { FollowupAnswer, FollowupKind } from '@/lib/reports/followup'
import { FOLLOWUP_ACTION_PENDING, type FollowupActionValue } from '@/lib/tracking/followup-action'

export type FollowupEventType =
  | 'metric_drilldown'
  | 'population_compare'
  | 'evidence_trace'
  | 'out_of_scope'
  | 'unrouted'

const EVENT_TYPE: Record<FollowupKind, FollowupEventType> = {
  metric: 'metric_drilldown',
  population: 'population_compare',
  evidence: 'evidence_trace',
  boundary: 'out_of_scope',
  urgent: 'out_of_scope',
  unrouted: 'unrouted',
}

export interface FollowupTrackingInput {
  common: CommonProps
  followupId: string
  answer: Pick<FollowupAnswer, 'kind' | 'metric' | 'anchor' | 'population' | 'comparison'>
  ruleVersion: string
  /** 追问当时默认 unknown；后续动作由接口层回填 */
  followupAction?: FollowupActionValue
  /** 追问针对单夜的指标时有质量等级；跨多夜窗口固定 null */
  quality?: DataQuality | null
}

export function buildFollowupEvents(input: FollowupTrackingInput): TrackingEvent[] {
  const { answer } = input
  const tracker = new Tracker()
  tracker.track('rpt_insight_followup', input.common, {
    followup_type: EVENT_TYPE[answer.kind],
    followup_action: input.followupAction ?? FOLLOWUP_ACTION_PENDING,
    followup_id: input.followupId,
    report_type: 'weekly',
    surface: 'user_ask',
    anchor_report: answer.anchor.reportType,
    anchor_metric: answer.anchor.metric,
    population_status: answer.population?.status ?? null,
    population_sample_size: answer.population?.sampleSize ?? null,
    population_source: answer.population?.source ?? null,
    window_nights: answer.comparison.windowNights,
    sample_nights: answer.comparison.sampleNights,
    quality: input.quality ?? null,
    rule_version: input.ruleVersion,
  })
  return [...tracker.all()]
}
