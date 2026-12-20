/**
 * 晨间摘要接口载荷（FR-RPT-01 / PG-02）。
 * 只把 AA-4 的结论映射成页面字段，不在此处重算任何指标。
 */
import { GRADE_LABEL, type ConclusionGrade, type DataQuality } from '@/lib/types'
import type { GradeReason } from '@/lib/rules/grade'
import type { Spo2LinkDecision } from '@/lib/rules/spo2-link'
import type { Spo2LinkRecordOutcome } from '@/lib/reports/spo2-link-store'
import type {
  MorningBranch,
  MorningMetricRow,
  MorningSummary,
  MorningTrace,
} from '@/lib/scenarios/aa4-morning'

/**
 * 次日摘要置顶展示位（FE-02 消费）。
 *
 * 只做站内强标记：AR-09 夜间不穿透（M0 定稿），不新增推送通道。
 */
export interface Spo2LinkPlacement {
  /** 置顶槽位：晨间摘要首屏 */
  slot: 'morning_top'
  /** 置顶顺序，0 为最前 */
  order: number
  /** 站内强标记 */
  strongMark: boolean
  channel: 'in_app'
  /** 本轮不新增推送 */
  push: false
}

/** 晨间摘要里的联动载荷：RE-02 判定 + 置顶展示位 + 本次落库结果 */
export interface Spo2LinkPayload extends Spo2LinkDecision {
  placement: Spo2LinkPlacement | null
  /** 跨请求去重证据；纯函数构造（未落库）时为 null */
  record: Spo2LinkRecordOutcome | null
}

/**
 * 次日摘要置顶展示位：本次联动成立时置顶；
 * 同一治疗夜重复打开（duplicate）且此前已触达过时仍保留卡片，避免刷新后消失。
 */
export function spo2LinkPlacement(
  decision: Spo2LinkDecision | null,
  record: Spo2LinkRecordOutcome | null = null,
): Spo2LinkPlacement | null {
  if (decision === null) return null
  const visible =
    (decision.deliver === true && decision.surface === 'morning_digest') ||
    (decision.status === 'duplicate' && record?.delivered === true)
  if (!visible) return null
  return { slot: 'morning_top', order: 0, strongMark: true, channel: 'in_app', push: false }
}

export interface MorningReportPayload {
  nightDate: string
  /** 以下三项沿用旧字段名，值统一为展示字符串；缺失时为 null，由页面按 DQ 显示占位 */
  usage: string | null
  ahi: string | null
  leakP95: string | null
  quality: DataQuality | null
  grade: ConclusionGrade | null
  gradeLabel: string | null
  reasons: GradeReason[]
  sampleNights: number
  window: string
  lastUpdate: string | null
  ruleVersion: string
  branch: MorningBranch
  conclusion: string | null
  advice: string
  followUps: string[]
  lines: string[]
  metrics: MorningMetricRow[]
  /** RE-02 血氧日间联动判定（BE-02 次日置顶与埋点消费）；无判定时为 null */
  spo2Link: Spo2LinkPayload | null
  trace: MorningTrace
  isPlaceholder: true
}

export function buildMorningReportPayload(
  summary: MorningSummary,
  lastUpdate: string | null,
  sampleNights: number,
  record: Spo2LinkRecordOutcome | null = null,
): MorningReportPayload {
  const row = (key: string) => summary.metrics.find((r) => r.key === key)
  const value = (key: string) => {
    const r = row(key)
    return r?.available ? r.value : null
  }

  return {
    nightDate: summary.nightDate,
    usage: value('usage'),
    ahi: value('ahi'),
    leakP95: value('leak'),
    quality: summary.quality,
    grade: summary.grade,
    gradeLabel: summary.grade ? GRADE_LABEL[summary.grade] : null,
    reasons: summary.reasons,
    sampleNights,
    window:
      summary.trace.range.from === summary.trace.range.to
        ? summary.trace.range.from
        : `${summary.trace.range.from} 至 ${summary.trace.range.to}`,
    lastUpdate,
    ruleVersion: summary.ruleVersion,
    branch: summary.branch,
    conclusion: summary.conclusion,
    advice: summary.advice,
    followUps: summary.followUps,
    lines: summary.lines,
    metrics: summary.metrics,
    spo2Link: summary.spo2Link
      ? {
          ...summary.spo2Link,
          placement: spo2LinkPlacement(summary.spo2Link, record),
          record,
        }
      : null,
    trace: { ...summary.trace, sampleNights },
    isPlaceholder: true,
  }
}
