/**
 * 血氧联动埋点（BE-02，M2-1；AC-19）。
 *
 * 口径：
 * - 首次日间联动：mon_event_fired + mon_alert_delivered（渠道固定站内 in_app）；
 * - 夜间命中只落库：mon_alert_suppressed（suppress_reason=silent）；
 * - 同一治疗夜重复请求（duplicate）：不产生任何事件，避免重复触达/埋点；
 * - 不新增推送：事件属性显式 is_push=false，链路中没有推送通道。
 */

import { Tracker } from '@/lib/tracking/tracker'
import type { CommonProps, TrackingEvent } from '@/lib/tracking/events'
import type { DataQuality } from '@/lib/types'
import type { Spo2LinkDecision } from '@/lib/rules/spo2-link'
import type { Spo2LinkRecordOutcome } from '@/lib/reports/spo2-link-store'

/** 站内渠道标识：本轮不新增推送，日间联动只走摘要/对话 */
export const SPO2_LINK_TRACKING_CHANNEL = 'in_app' as const

export interface Spo2LinkTrackingInput {
  common: CommonProps
  decision: Spo2LinkDecision
  record: Spo2LinkRecordOutcome
  /** 该夜数据质量（mon_event_fired 必需属性） */
  quality?: DataQuality | null
  nightDate: string
}

export function buildSpo2LinkEvents(input: Spo2LinkTrackingInput): TrackingEvent[] {
  const { decision, record, common } = input
  // 重复请求不重复埋点（同一治疗夜去重窗口内）
  if (record.duplicate || !record.recorded) return []

  const tracker = new Tracker()

  if (decision.status === 'linked') {
    tracker.track('mon_event_fired', common, {
      event_type: 'spo2_drop',
      alert_level: decision.level,
      quality: input.quality ?? null,
      night_date: input.nightDate,
      dedupe_key: decision.dedupeKey,
    })
    tracker.track('mon_alert_delivered', common, {
      channel: SPO2_LINK_TRACKING_CHANNEL,
      surface: decision.surface,
      night_date: input.nightDate,
      dedupe_key: decision.dedupeKey,
      minutes: decision.minutes,
      /** 站内强标记，不新增推送 */
      is_push: false,
    })
  } else if (decision.status === 'night_record_only') {
    tracker.track('mon_alert_suppressed', common, {
      suppress_reason: 'silent',
      channel: SPO2_LINK_TRACKING_CHANNEL,
      surface: 'night_record_only',
      night_date: input.nightDate,
      dedupe_key: decision.dedupeKey,
      is_push: false,
    })
  }

  return [...tracker.all()]
}
